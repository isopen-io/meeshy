package me.meeshy.sdk.profile

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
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

    /** Le serveur a refusé : la ligne est revenue comme avant. */
    REJECTED,
}

sealed interface MyAddressWrite {
    /** Le serveur a répondu : la liste porte sa version. */
    data object Applied : MyAddressWrite

    /** Pas de réseau : le geste reste affiché et part dans la file hors ligne. */
    data object Queued : MyAddressWrite

    data class Refused(val reason: MyAddressRefusal) : MyAddressWrite
}

/** Où part une écriture quand le réseau manque (l'outbox en production) : `key` distingue deux créations du même couple. */
fun interface MyAddressWriteQueue {
    suspend fun enqueue(method: String, endpoint: String, body: JsonObject, key: String)
}

/**
 * Les écritures de « Mes adresses » : ajouter, modifier, masquer, supprimer, réordonner. Chaque geste suit le même chemin —
 * instantané du cache, ÉCRITURE OPTIMISTE dans le cache (l'écran la peint aussitôt), appel au serveur, puis :
 * réponse → la ligne du serveur remplace la nôtre ([Applied][MyAddressWrite.Applied]) ; réseau coupé ou 5xx → le geste reste
 * affiché et part dans la file ([Queued][MyAddressWrite.Queued]) ; refus décidé par la passerelle (4xx) → retour arrière à
 * l'instantané ([Refused][MyAddressWrite.Refused]). Les gestes sont sérialisés : un retour arrière n'écrase jamais l'effet d'un
 * geste plus récent. Une ligne créée hors ligne porte un identifiant provisoire (`pending_…`) : tant que le serveur ne lui en
 * a pas donné, elle ne se modifie, ne se supprime ni ne se réordonne (le serveur ne connaît pas son identifiant).
 */
@Singleton
class MyAddressesWriter @Inject constructor(
    private val api: MyAddressesApi,
    private val repository: MyAddressesRepository,
    private val queue: MyAddressWriteQueue,
) {
    private val gestures = Mutex()
    private val json = Json { encodeDefaults = true }

    suspend fun add(draft: MyAddressDraft): MyAddressWrite = gestures.withLock {
        val body = MyAddressBody.of(draft) ?: return@withLock MyAddressWrite.Refused(MyAddressRefusal.INVALID)
        val before = repository.cached().orEmpty()
        if (before.size >= MY_ADDRESS_MAX_COUNT) return@withLock MyAddressWrite.Refused(MyAddressRefusal.LIMIT_REACHED)
        val epoch = repository.epoch()
        val pendingId = MyAddresses.PENDING_PREFIX + UUID.randomUUID()
        val provisional = MyAddress(
            id = pendingId, title = body.title, url = body.url, glyph = draft.glyph, position = before.size,
            isShown = draft.isShown, clicks = 0, circle = draft.circle,
        )
        repository.put(before + provisional, epoch)
        when (val result = apiCall { api.create(body) }) {
            is NetworkResult.Success -> {
                val served = MyAddresses.decode(listOf(result.data)).firstOrNull()
                if (served == null) repository.refresh() else swap(pendingId, served, epoch)
                MyAddressWrite.Applied
            }
            is NetworkResult.Failure -> failed(result, before, epoch) {
                queue.enqueue("POST", ApiRoutesUsers.ME_ADDRESSES, bodyOf(body), pendingId)
            }
        }
    }

    suspend fun edit(id: String, draft: MyAddressDraft): MyAddressWrite = gestures.withLock {
        if (MyAddresses.isPending(id)) return@withLock MyAddressWrite.Refused(MyAddressRefusal.STILL_SENDING)
        val body = MyAddressBody.of(draft) ?: return@withLock MyAddressWrite.Refused(MyAddressRefusal.INVALID)
        val before = repository.cached().orEmpty()
        val current = before.firstOrNull { it.id == id } ?: return@withLock MyAddressWrite.Refused(MyAddressRefusal.REJECTED)
        val epoch = repository.epoch()
        val edited = current.copy(
            title = body.title, url = body.url, glyph = draft.glyph, circle = draft.circle, isShown = draft.isShown,
        )
        repository.put(before.map { if (it.id == id) edited else it }, epoch)
        when (val result = apiCall { api.update(id, body) }) {
            is NetworkResult.Success -> {
                MyAddresses.decode(listOf(result.data)).firstOrNull()?.let { swap(id, it, epoch) }
                MyAddressWrite.Applied
            }
            is NetworkResult.Failure -> failed(result, before, epoch) {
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

    suspend fun remove(id: String): MyAddressWrite = gestures.withLock {
        if (MyAddresses.isPending(id)) return@withLock MyAddressWrite.Refused(MyAddressRefusal.STILL_SENDING)
        val before = repository.cached().orEmpty()
        if (before.none { it.id == id }) return@withLock MyAddressWrite.Refused(MyAddressRefusal.REJECTED)
        val epoch = repository.epoch()
        repository.put(before.filterNot { it.id == id }, epoch)
        when (val result = apiCall { api.delete(id) }) {
            is NetworkResult.Success -> MyAddressWrite.Applied
            is NetworkResult.Failure -> failed(result, before, epoch, alreadyDone = result.error.httpStatus == NOT_FOUND) {
                queue.enqueue("DELETE", "${ApiRoutesUsers.ME_ADDRESSES}/$id", JsonObject(emptyMap()), "")
            }
        }
    }

    suspend fun move(from: Int, to: Int): MyAddressWrite = gestures.withLock {
        val before = repository.cached().orEmpty()
        if (before.any { MyAddresses.isPending(it.id) }) return@withLock MyAddressWrite.Refused(MyAddressRefusal.STILL_SENDING)
        val moved = MyAddresses.moved(before, from, to)
        if (moved == before) return@withLock MyAddressWrite.Applied
        val epoch = repository.epoch()
        repository.put(moved, epoch)
        val order = MyAddressOrderBody(moved.map { it.id })
        when (val result = apiCall { api.reorder(order) }) {
            is NetworkResult.Success -> {
                val served = MyAddresses.decode(result.data.addresses)
                if (served.size == moved.size) repository.put(served, epoch)
                MyAddressWrite.Applied
            }
            is NetworkResult.Failure -> failed(result, before, epoch) {
                queue.enqueue("PUT", ApiRoutesUsers.ME_ADDRESSES_ORDER, orderOf(order), "")
            }
        }
    }

    private fun swap(id: String, served: MyAddress, epoch: Long) {
        repository.put(repository.cached().orEmpty().map { if (it.id == id) served else it }, epoch)
    }

    private fun bodyOf(body: MyAddressBody): JsonObject = json.encodeToJsonElement(MyAddressBody.serializer(), body) as JsonObject

    private fun orderOf(order: MyAddressOrderBody): JsonObject = json.encodeToJsonElement(MyAddressOrderBody.serializer(), order) as JsonObject

    /**
     * L'échec d'un appel : un échec que la file saura rejouer (réseau, 5xx) garde le geste affiché et le met en file ; un refus
     * décidé par la passerelle remet l'instantané — sauf si l'état voulu est déjà atteint ([alreadyDone], une suppression
     * d'une adresse déjà partie).
     */
    private suspend fun failed(
        failure: NetworkResult.Failure,
        before: List<MyAddress>,
        epoch: Long,
        alreadyDone: Boolean = false,
        enqueue: suspend () -> Unit,
    ): MyAddressWrite {
        if (failure.error.code == LIMIT_CODE) return rollback(before, epoch, limit = true)
        return when (OutboxResultClassifier.classify(failure)) {
            OutboxFailureClass.Transient -> park(before, epoch, enqueue)
            is OutboxFailureClass.Definitive -> if (alreadyDone) MyAddressWrite.Applied else rollback(before, epoch, limit = false)
            is OutboxFailureClass.DailyLimit -> rollback(before, epoch, limit = false)
        }
    }

    private suspend fun park(before: List<MyAddress>, epoch: Long, enqueue: suspend () -> Unit): MyAddressWrite =
        try {
            enqueue()
            MyAddressWrite.Queued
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
