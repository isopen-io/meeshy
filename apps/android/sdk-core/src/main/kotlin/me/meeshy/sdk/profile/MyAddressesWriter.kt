package me.meeshy.sdk.profile

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import me.meeshy.sdk.model.profile.MY_ADDRESS_MAX_COUNT
import me.meeshy.sdk.model.profile.MyAddress
import me.meeshy.sdk.model.profile.MyAddressBody
import me.meeshy.sdk.model.profile.MyAddressDraft
import me.meeshy.sdk.model.profile.MyAddressOrderBody
import me.meeshy.sdk.model.profile.MyAddresses
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.MyAddressesApi
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.net.routes.ApiRoutesUsers
import me.meeshy.sdk.outbox.OutboxFailureClass
import me.meeshy.sdk.outbox.OutboxResultClassifier
import me.meeshy.sdk.session.AccountClosedException
import me.meeshy.sdk.session.AccountFence
import me.meeshy.sdk.session.AccountTicket
import me.meeshy.sdk.session.withAccountTicket
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton

/** Pourquoi une écriture n'a pas eu lieu — ce que l'écran dit à l'utilisateur. */
enum class MyAddressRefusal {
    /** Titre ou adresse que la règle d'écriture refuse : rien n'est parti. */
    INVALID,

    /** La ligne n'a pas encore reçu son identifiant du serveur (créée hors ligne) : elle ne se modifie pas encore. */
    STILL_SENDING,

    /** Douze adresses au plus. */
    LIMIT_REACHED,

    /** Le serveur a refusé (ou le compte s'est fermé) : la ligne est revenue comme avant — ou partie, si l'adresse n'existe plus. */
    REJECTED,
}

sealed interface MyAddressWrite {
    /** Le serveur a répondu : la liste porte sa version. */
    data object Applied : MyAddressWrite

    /** Pas de réseau : le geste reste affiché et part dans la file hors ligne. */
    data object Queued : MyAddressWrite

    data class Refused(val reason: MyAddressRefusal) : MyAddressWrite
}

/**
 * Où part une écriture quand le réseau manque (l'outbox en production) : `key` distingue deux créations du même couple. Elle
 * part sous le compte du ticket ambiant ; un compte fermé entre-temps la refuse ([AccountClosedException]).
 */
fun interface MyAddressWriteQueue {
    suspend fun enqueue(method: String, endpoint: String, body: JsonObject, key: String)

    /** Émet chaque fois que la file vient de rendre sa dernière écriture d'adresse (livrée ou abandonnée). */
    fun settled(): Flow<Unit> = emptyFlow()

    /** Un refus définitif rendu par la passerelle AU REJEU (la douzième adresse dépassée) : l'écran encore ouvert le dit. */
    fun refused(): Flow<MyAddressRefusal> = emptyFlow()
}

/**
 * Les écritures de « Mes adresses » : ajouter, modifier, masquer, supprimer, réordonner. Chaque geste suit le même chemin —
 * instantané du cache, ÉCRITURE OPTIMISTE dans le cache (l'écran la peint aussitôt), appel au serveur, puis :
 * réponse → la ligne du serveur remplace la nôtre ([Applied][MyAddressWrite.Applied]) ; réseau coupé ou 5xx → le geste reste
 * affiché et part dans la file ([Queued][MyAddressWrite.Queued]) ; refus décidé par la passerelle (4xx) → retour arrière à
 * l'instantané ([Refused][MyAddressWrite.Refused]). Les gestes sont sérialisés : un retour arrière n'écrase jamais l'effet d'un
 * geste plus récent. Une ligne créée hors ligne porte un identifiant provisoire (`pending_…`) : tant que le serveur ne lui en
 * a pas donné, elle ne se modifie, ne se supprime ni ne se réordonne (le serveur ne connaît pas son identifiant).
 *
 * Un geste commencé va au bout même si l'écran qui l'a lancé disparaît ([NonCancellable]) : sinon la ligne optimiste resterait
 * peinte sans être ni envoyée, ni mise en file, ni retirée. Et il appartient au compte sous lequel il a commencé
 * ([AccountTicket]) : tombé hors ligne après une déconnexion, il n'entre jamais dans la file du compte suivant. Un geste qui
 * attendait le verrou pendant une bascule de compte est refusé sans appel ; chaque appel passe par [AccountFence.guard], que
 * la fermeture du compte annule et attend — jamais une requête de A sous le jeton de B, jamais sa réponse dans le cache de B.
 *
 * Le 404 que la passerelle rend pour une adresse absente ne porte AUCUN code : il se lit par son statut. Supprimer une adresse
 * déjà partie est fait ; modifier une adresse disparue la retire de la liste. Ni l'un ni l'autre ne part en file.
 */
@Singleton
class MyAddressesWriter @Inject constructor(
    private val api: MyAddressesApi,
    private val repository: MyAddressesRepository,
    private val queue: MyAddressWriteQueue,
    private val fence: AccountFence,
) {
    private val gestures = Mutex()
    private val json = Json { encodeDefaults = true }

    /** Émet quand l'outbox a rendu ses écritures d'adresses : la liste du serveur fait de nouveau foi. */
    val settled: Flow<Unit> get() = queue.settled()

    /** Les refus définitifs rendus par la file au rejeu : à dire tant que l'écran est ouvert. */
    val refused: Flow<MyAddressRefusal> get() = queue.refused()

    private suspend fun gesture(block: suspend (AccountTicket) -> MyAddressWrite): MyAddressWrite {
        val ticket = fence.currentTicket()
        return gestures.withLock {
            withContext(NonCancellable) {
                if (!fence.isCurrent(ticket)) MyAddressWrite.Refused(MyAddressRefusal.REJECTED) else repository.writing { block(ticket) }
            }
        }
    }

    /** L'appel au serveur sous le compte du geste : `null` si ce compte s'est fermé avant ou pendant l'appel. */
    private suspend fun <T> call(ticket: AccountTicket, request: suspend () -> NetworkResult<T>): NetworkResult<T>? =
        fence.guard(ticket) { request() }

    suspend fun add(draft: MyAddressDraft): MyAddressWrite = gesture { ticket ->
        val body = MyAddressBody.of(draft) ?: return@gesture MyAddressWrite.Refused(MyAddressRefusal.INVALID)
        val before = repository.cached().orEmpty()
        if (before.size >= MY_ADDRESS_MAX_COUNT) return@gesture MyAddressWrite.Refused(MyAddressRefusal.LIMIT_REACHED)
        val epoch = repository.epoch()
        val pendingId = MyAddresses.PENDING_PREFIX + UUID.randomUUID()
        val provisional = MyAddress(
            id = pendingId, title = body.title, url = body.url, glyph = draft.glyph, position = before.size,
            isShown = draft.isShown, clicks = 0, circle = draft.circle,
        )
        repository.put(before + provisional, epoch)
        when (val result = call(ticket) { apiCall { api.create(body) } }) {
            null -> rollback(before, epoch, limit = false)
            is NetworkResult.Success -> {
                val served = MyAddresses.decode(listOf(result.data)).firstOrNull()
                if (served == null) fence.guard(ticket) { repository.reload(epoch) } else swap(pendingId, served, epoch)
                MyAddressWrite.Applied
            }
            is NetworkResult.Failure -> failed(result, before, epoch, ticket) {
                queue.enqueue("POST", ApiRoutesUsers.ME_ADDRESSES, bodyOf(body), pendingId)
            }
        }
    }

    suspend fun edit(id: String, draft: MyAddressDraft): MyAddressWrite = gesture { ticket ->
        if (MyAddresses.isPending(id)) return@gesture MyAddressWrite.Refused(MyAddressRefusal.STILL_SENDING)
        val body = MyAddressBody.of(draft) ?: return@gesture MyAddressWrite.Refused(MyAddressRefusal.INVALID)
        val before = repository.cached().orEmpty()
        val current = before.firstOrNull { it.id == id } ?: return@gesture MyAddressWrite.Refused(MyAddressRefusal.REJECTED)
        val epoch = repository.epoch()
        val edited = current.copy(
            title = body.title, url = body.url, glyph = draft.glyph, circle = draft.circle, isShown = draft.isShown,
        )
        repository.put(before.map { if (it.id == id) edited else it }, epoch)
        when (val result = call(ticket) { apiCall { api.update(id, body) } }) {
            null -> rollback(before, epoch, limit = false)
            is NetworkResult.Success -> {
                MyAddresses.decode(listOf(result.data)).firstOrNull()?.let { swap(id, it, epoch) }
                MyAddressWrite.Applied
            }
            is NetworkResult.Failure -> failed(result, before, epoch, ticket, gone = { gone(before, id, epoch) }) {
                queue.enqueue("PATCH", "${ApiRoutesUsers.ME_ADDRESSES}/$id", bodyOf(body), "")
            }
        }
    }

    /** Masquer (ou ré-afficher) : une modification qui ne change que l'état affiché sur la fiche. */
    suspend fun setShown(id: String, shown: Boolean): MyAddressWrite {
        val current = repository.cached().orEmpty().firstOrNull { it.id == id }
            ?: return MyAddressWrite.Refused(MyAddressRefusal.REJECTED)
        return edit(id, MyAddressDraft.of(current).copy(isShown = shown))
    }

    suspend fun remove(id: String): MyAddressWrite = gesture { ticket ->
        if (MyAddresses.isPending(id)) return@gesture MyAddressWrite.Refused(MyAddressRefusal.STILL_SENDING)
        val before = repository.cached().orEmpty()
        if (before.none { it.id == id }) return@gesture MyAddressWrite.Refused(MyAddressRefusal.REJECTED)
        val epoch = repository.epoch()
        repository.put(before.filterNot { it.id == id }, epoch)
        when (val result = call(ticket) { apiCall { api.delete(id) } }) {
            null -> rollback(before, epoch, limit = false)
            is NetworkResult.Success -> MyAddressWrite.Applied
            is NetworkResult.Failure -> failed(result, before, epoch, ticket, gone = { MyAddressWrite.Applied }) {
                queue.enqueue("DELETE", "${ApiRoutesUsers.ME_ADDRESSES}/$id", JsonObject(emptyMap()), "")
            }
        }
    }

    suspend fun move(from: Int, to: Int): MyAddressWrite = gesture { ticket ->
        val before = repository.cached().orEmpty()
        if (before.any { MyAddresses.isPending(it.id) }) return@gesture MyAddressWrite.Refused(MyAddressRefusal.STILL_SENDING)
        val moved = MyAddresses.moved(before, from, to)
        if (moved == before) return@gesture MyAddressWrite.Applied
        val epoch = repository.epoch()
        repository.put(moved, epoch)
        val order = MyAddressOrderBody(moved.map { it.id })
        when (val result = call(ticket) { apiCall { api.reorder(order) } }) {
            null -> rollback(before, epoch, limit = false)
            is NetworkResult.Success -> {
                val served = MyAddresses.decode(result.data.addresses)
                if (served.size == moved.size) repository.put(served, epoch)
                MyAddressWrite.Applied
            }
            is NetworkResult.Failure -> failed(result, before, epoch, ticket) {
                queue.enqueue("PUT", ApiRoutesUsers.ME_ADDRESSES_ORDER, orderOf(order), "")
            }
        }
    }

    /** L'adresse n'existe plus sur le serveur : elle quitte la liste, et le geste ne se rejoue pas. */
    private fun gone(before: List<MyAddress>, id: String, epoch: Long): MyAddressWrite {
        repository.put(before.filterNot { it.id == id }, epoch)
        return MyAddressWrite.Refused(MyAddressRefusal.REJECTED)
    }

    private fun swap(id: String, served: MyAddress, epoch: Long) {
        repository.put(repository.cached().orEmpty().map { if (it.id == id) served else it }, epoch)
    }

    private fun bodyOf(body: MyAddressBody): JsonObject = json.encodeToJsonElement(MyAddressBody.serializer(), body) as JsonObject

    private fun orderOf(order: MyAddressOrderBody): JsonObject = json.encodeToJsonElement(MyAddressOrderBody.serializer(), order) as JsonObject

    /**
     * L'échec d'un appel : un échec que la file saura rejouer (réseau, 5xx) garde le geste affiché et le met en file ; un refus
     * décidé par la passerelle remet l'instantané. Un 404 sur une adresse NOMMÉE ([gone]) dit qu'elle n'existe plus : la
     * passerelle le rend sans code, donc il se lit au statut, jamais au classifieur (qui le prendrait pour un 404 de proxy).
     */
    private suspend fun failed(
        failure: NetworkResult.Failure,
        before: List<MyAddress>,
        epoch: Long,
        ticket: AccountTicket,
        gone: (() -> MyAddressWrite)? = null,
        enqueue: suspend () -> Unit,
    ): MyAddressWrite {
        if (failure.error.code == LIMIT_CODE) return rollback(before, epoch, limit = true)
        if (gone != null && failure.error.httpStatus == NOT_FOUND) return gone()
        return when (OutboxResultClassifier.classify(failure)) {
            OutboxFailureClass.Transient -> park(before, epoch) { withAccountTicket(ticket) { enqueue() } }
            is OutboxFailureClass.Definitive -> rollback(before, epoch, limit = false)
            is OutboxFailureClass.DailyLimit -> rollback(before, epoch, limit = false)
        }
    }

    private suspend fun park(before: List<MyAddress>, epoch: Long, enqueue: suspend () -> Unit): MyAddressWrite =
        try {
            enqueue()
            MyAddressWrite.Queued
        } catch (_: AccountClosedException) {
            rollback(before, epoch, limit = false)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            rollback(before, epoch, limit = false)
        }

    private fun rollback(before: List<MyAddress>, epoch: Long, limit: Boolean): MyAddressWrite {
        repository.put(before, epoch)
        return MyAddressWrite.Refused(if (limit) MyAddressRefusal.LIMIT_REACHED else MyAddressRefusal.REJECTED)
    }

    private companion object {
        const val NOT_FOUND = 404
        const val LIMIT_CODE = "ADDRESS_LIMIT_REACHED"
    }
}
