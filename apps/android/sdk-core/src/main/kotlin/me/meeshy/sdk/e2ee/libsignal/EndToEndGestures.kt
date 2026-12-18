package me.meeshy.sdk.e2ee.libsignal

import java.time.Instant
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import me.meeshy.core.e2ee.content.E2eeSignalAction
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
}

/**
 * **Les gestes d'une conversation chiffrée partent en signaux** (#13142, #14618), miroir de `EndToEndSignalCommands` (iOS) :
 * l'effet local d'abord, la remise ensuite, le retour arrière si elle échoue. Hors ligne rien n'attend : la file durable ne
 * porte que des gestes en clair.
 *
 * Un geste commencé se TERMINE, écran quitté ou non : il court sur [scope], celui de l'application. Sur celui du fil, un
 * retour en arrière laissait ma bulle masquée sans que le signal soit parti.
 */
@Singleton
internal class EndToEndGestures internal constructor(
    private val signaling: EndToEndSignaling,
    private val store: EndToEndGestureStore,
    private val account: () -> String?,
    private val scope: CoroutineScope,
    private val nowMillis: () -> Long = System::currentTimeMillis,
) {
    @Inject
    constructor(runtime: EndToEndMessagingRuntime, store: RoomEndToEndSignalStore, session: SessionRepository) :
        this(runtime, store, { session.currentUserId }, CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1)))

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

    private suspend fun delete(out: Outgoing, gesture: EndToEndGesture.DeleteForEveryone): Boolean {
        val before = store.acknowledged(gesture.messageId) ?: return false
        val deletedAt = nowIso()
        store.hideAwaitingConfirmation(before.id, deletedAt)
        if (out.send(E2eeSignalAction.DeleteForEveryone(before.id))) {
            signaling.rememberDeleted(out.me, out.conversationId, before.id)
            store.markDeleted(before.id, out.conversationId, deletedAt)
            return true
        }
        store.restore(before)
        return false
    }

    /** Ouverte est ouverte : le clair quitte le coffre d'abord, et un envoi refusé ne le rend jamais. */
    private suspend fun open(out: Outgoing, gesture: EndToEndGesture.ViewOnceOpened): Boolean {
        val target = store.acknowledged(gesture.messageId)?.id ?: gesture.messageId.takeUnless(ObjectIdGuard::isLocalId) ?: return false
        store.markViewOnceOpened(target, out.conversationId, out.me)
        return out.send(E2eeSignalAction.ViewOnceOpened(target))
    }

    private fun nowIso(): String = Instant.ofEpochMilli(nowMillis()).toString()

    private inner class Outgoing(val me: String, val conversationId: String, val peerUserId: String) {
        suspend fun send(action: E2eeSignalAction): Boolean = try {
            signaling.send(me, conversationId, peerUserId, action)
            true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            Timber.w("e2ee signal not sent: %s", failure.javaClass.simpleName)
            false
        }
    }
}
