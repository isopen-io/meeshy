package me.meeshy.sdk.e2ee.libsignal

import java.time.Instant
import java.util.concurrent.ConcurrentHashMap
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import me.meeshy.core.e2ee.content.E2eeSignalAction
import me.meeshy.core.e2ee.signal.E2eeDeletionIntent
import me.meeshy.core.e2ee.wire.E2eeErrorCode
import me.meeshy.core.e2ee.wire.E2eeRemoteException
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ObjectIdGuard
import me.meeshy.sdk.session.SessionRepository
import timber.log.Timber

/** Un geste sur le fil d'un tête-à-tête chiffré de bout en bout : il part en SIGNAL chiffré, jamais par la route en clair. */
public sealed interface EndToEndGesture {
    public data class React(val messageId: String, val emoji: String, val adding: Boolean) : EndToEndGesture
    public data class Pin(val messageId: String, val pinned: Boolean) : EndToEndGesture
    public data class DeleteForEveryone(val messageId: String) : EndToEndGesture
    public data class Typing(val active: Boolean) : EndToEndGesture

    /** Une vue unique ouverte ici : elle se consomme sur mes autres appareils, et le correspondant l'apprend. */
    public data class ViewOnceOpened(val messageId: String) : EndToEndGesture
}

/** Ce qu'un geste lit et reprend sur la ligne locale, au-delà de ce qu'un signal reçu écrit. */
internal interface EndToEndGestureStore : EndToEndSignalStore {
    /** Le message tel que le cache le tient, sous son identifiant SERVEUR ; `null` tant que la passerelle ne l'a pas acquitté. */
    suspend fun acknowledged(messageId: String): ApiMessage?

    /** La bulle part tout de suite ; le clair ne quitte le coffre qu'une fois le signal accepté ([markDeleted]). */
    suspend fun hideAwaitingConfirmation(messageId: String, deletedAtIso: String)
    suspend fun restore(snapshot: ApiMessage)

    /** La bulle masquée revient sans instantané : son clair n'a pas quitté le coffre, ses pièces reviennent à la prochaine page. */
    suspend fun giveBack(messageId: String)
}

/**
 * Le journal DURABLE des suppressions pour tous en cours (#24343), tenu au coffre : écrit avant le masquage, relu au
 * lancement. Un coffre qui ne s'écrit pas LÈVE : rien n'est masqué sans intention gardée.
 */
public interface EndToEndDeletionJournal {
    public suspend fun pendingDeletions(userId: String): List<E2eeDeletionIntent>
    public suspend fun rememberDeletion(userId: String, intent: E2eeDeletionIntent)
    public suspend fun forgetDeletion(userId: String, messageId: String)
}

/**
 * **Les gestes d'une conversation chiffrée partent en signaux** (#13142, #14618), miroir de `EndToEndSignalCommands` (iOS) :
 * l'effet local d'abord, la remise ensuite, le retour arrière si elle échoue. Hors ligne rien n'attend : la file durable ne
 * porte que des gestes en clair.
 *
 * Un geste commencé se TERMINE, écran quitté ou non : il court sur [scope], celui de l'application. Sur celui du fil, un
 * retour en arrière laissait ma bulle masquée sans que le signal soit parti.
 *
 * **Une suppression pour tous survit au processus** (#24343) : son intention s'écrit au [journal] AVANT le masquage, et
 * [resumeDeletions] la rejoue au lancement et à chaque reconnexion. Menace couverte : aucune — c'est une garantie de
 * cohérence (ma bulle masquée chez moi est supprimée chez l'autre). Le journal ne quitte pas le coffre scellé.
 */
@Singleton
internal class EndToEndGestures internal constructor(
    private val signaling: EndToEndSignaling,
    private val store: EndToEndGestureStore,
    private val account: () -> String?,
    private val scope: CoroutineScope,
    private val nowMillis: () -> Long = System::currentTimeMillis,
    private val journal: EndToEndDeletionJournal,
) {
    @Inject
    constructor(runtime: EndToEndMessagingRuntime, store: RoomEndToEndSignalStore, session: SessionRepository) : this(
        runtime,
        store,
        { session.currentUserId },
        CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1)),
        journal = runtime,
    )

    /** Les suppressions dont le signal est en vol ICI : la reprise ne les double pas. */
    private val sending: MutableSet<String> = ConcurrentHashMap.newKeySet()

    /** `false` : le geste n'a pas eu lieu, et plus rien n'en reste à l'écran. */
    fun perform(conversationId: String, peerUserId: String, gesture: EndToEndGesture): Deferred<Boolean> = scope.async {
        try {
            performNow(conversationId, peerUserId, gesture)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            Timber.w("e2ee gesture failed: %s", failure.javaClass.simpleName)
            false
        }
    }

    private suspend fun performNow(conversationId: String, peerUserId: String, gesture: EndToEndGesture): Boolean {
        val me = account()?.takeIf { it.isNotBlank() } ?: return false
        val out = Outgoing(me, conversationId, peerUserId)
        return when (gesture) {
            is EndToEndGesture.Typing -> out.send(E2eeSignalAction.Typing(gesture.active))
            is EndToEndGesture.React -> react(out, gesture)
            is EndToEndGesture.Pin -> pin(out, gesture)
            is EndToEndGesture.DeleteForEveryone -> delete(out, gesture)
            is EndToEndGesture.ViewOnceOpened -> open(out, gesture)
        }
    }

    private suspend fun react(out: Outgoing, gesture: EndToEndGesture.React): Boolean {
        val target = store.acknowledged(gesture.messageId)?.id ?: return false
        val written = store.react(target, out.conversationId, gesture.emoji, gesture.adding, out.me)
        if (out.send(E2eeSignalAction.Reaction(target, gesture.emoji, removed = !gesture.adding))) return true
        if (written == ReactionWrite.MOVED) store.react(target, out.conversationId, gesture.emoji, !gesture.adding, out.me)
        return false
    }

    private suspend fun pin(out: Outgoing, gesture: EndToEndGesture.Pin): Boolean {
        val before = store.acknowledged(gesture.messageId) ?: return false
        store.pin(before.id, out.conversationId, nowIso().takeIf { gesture.pinned }, out.me.takeIf { gesture.pinned })
        if (out.send(E2eeSignalAction.Pin(before.id, gesture.pinned))) return true
        store.pin(before.id, out.conversationId, before.pinnedAt, before.pinnedBy)
        return false
    }

    /**
     * L'intention d'abord, au coffre ; puis la bulle part ; le clair ne quitte le coffre qu'une fois le signal accepté. Un
     * envoi qui échoue OUBLIE l'intention avant de rendre la bulle : tuée entre les deux, l'app ne rejoue jamais une
     * suppression que l'utilisateur a vue refusée.
     */
    private suspend fun delete(out: Outgoing, gesture: EndToEndGesture.DeleteForEveryone): Boolean {
        val before = store.acknowledged(gesture.messageId) ?: return false
        if (!sending.add(before.id)) return false
        try {
            val deletedAt = nowIso()
            journal.rememberDeletion(out.me, E2eeDeletionIntent(before.id, out.conversationId, out.peerUserId, nowMillis()))
            store.hideAwaitingConfirmation(before.id, deletedAt)
            if (out.send(E2eeSignalAction.DeleteForEveryone(before.id))) {
                confirmDeleted(out, before.id, deletedAt)
                return true
            }
            journal.forgetDeletion(out.me, before.id)
            store.restore(before)
            return false
        } finally {
            sending.remove(before.id)
        }
    }

    private suspend fun confirmDeleted(out: Outgoing, messageId: String, deletedAtIso: String) {
        signaling.rememberDeleted(out.me, out.conversationId, messageId)
        store.markDeleted(messageId, out.conversationId, deletedAtIso)
        journal.forgetDeletion(out.me, messageId)
    }

    /**
     * Rejoue les suppressions pour tous que le processus a laissées en cours (#24343). Le signal est idempotent : rejoué
     * après une remise déjà acceptée, il ne change rien chez le correspondant. L'intention se RELIT au coffre une fois le
     * message réservé : réglée entre-temps par le geste lui-même, elle ne se rejoue pas. Une panne garde l'intention et la
     * bulle masquée ; un refus définitif de la passerelle, ou [RESUME_LIMIT_MILLIS] écoulé, rend la bulle — la masquer sans
     * fin mentirait sur ce que l'autre lit.
     */
    suspend fun resumeDeletions() {
        val me = account()?.takeIf { it.isNotBlank() } ?: return
        journal.pendingDeletions(me).forEach { listed ->
            if (!sending.add(listed.messageId)) return@forEach
            try {
                journal.pendingDeletions(me).firstOrNull { it.messageId == listed.messageId }?.let { resume(me, it) }
            } finally {
                sending.remove(listed.messageId)
            }
        }
    }

    private suspend fun resume(me: String, intent: E2eeDeletionIntent) {
        val out = Outgoing(me, intent.conversationId, intent.peerUserId)
        val givenUp = when (out.deliver(E2eeSignalAction.DeleteForEveryone(intent.messageId))) {
            Delivery.ACCEPTED -> {
                confirmDeleted(out, intent.messageId, Instant.ofEpochMilli(intent.requestedAt).toString())
                return
            }
            Delivery.REFUSED -> true
            Delivery.UNREACHED -> nowMillis() - intent.requestedAt > RESUME_LIMIT_MILLIS
        }
        if (!givenUp) return
        journal.forgetDeletion(me, intent.messageId)
        store.giveBack(intent.messageId)
    }

    /** Ouverte est ouverte : le clair quitte le coffre d'abord, et un envoi refusé ne le rend jamais. */
    private suspend fun open(out: Outgoing, gesture: EndToEndGesture.ViewOnceOpened): Boolean {
        val target = store.acknowledged(gesture.messageId)?.id ?: gesture.messageId.takeUnless(ObjectIdGuard::isLocalId) ?: return false
        store.markViewOnceOpened(target, out.conversationId, out.me)
        return out.send(E2eeSignalAction.ViewOnceOpened(target))
    }

    private fun nowIso(): String = Instant.ofEpochMilli(nowMillis()).toString()

    /** Ce que la passerelle a fait d'un signal : accepté, refusé pour de bon, ou jamais joint (réseau, coffre, appareil à relier). */
    private enum class Delivery { ACCEPTED, REFUSED, UNREACHED }

    private inner class Outgoing(val me: String, val conversationId: String, val peerUserId: String) {
        suspend fun send(action: E2eeSignalAction): Boolean = deliver(action) == Delivery.ACCEPTED

        suspend fun deliver(action: E2eeSignalAction): Delivery = try {
            signaling.send(me, conversationId, peerUserId, action)
            Delivery.ACCEPTED
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            Timber.w("e2ee signal not sent: %s", failure.javaClass.simpleName)
            if (isDefinitive(failure)) Delivery.REFUSED else Delivery.UNREACHED
        }
    }

    /** 403 ou 404 de la passerelle : plus membre, conversation ou message disparus. Un appareil à relier se reprend, lui. */
    private fun isDefinitive(failure: Exception): Boolean =
        failure is E2eeRemoteException && (failure.httpStatus == 403 || failure.httpStatus == 404) &&
            failure.code != E2eeErrorCode.DEVICE_NOT_BOUND

    internal companion object {
        /** La rétention des enveloppes de la passerelle : au-delà, le message visé n'est plus servi à personne. */
        const val RESUME_LIMIT_MILLIS: Long = 30L * 86_400_000L
    }
}
