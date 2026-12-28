package me.meeshy.sdk.notification

import androidx.room.withTransaction
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.conversation.ConversationRefreshSignal
import me.meeshy.sdk.conversation.MessageEntityFactory
import me.meeshy.sdk.conversation.MessageIdReconciliation
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import me.meeshy.sdk.lock.sealsContentOf
import me.meeshy.sdk.model.EndToEndRegime
import me.meeshy.sdk.model.MinimalMessageSeed
import me.meeshy.sdk.model.push.PushMessageRef
import me.meeshy.sdk.model.push.PushPayload
import me.meeshy.sdk.model.push.PushPrefetchPolicy
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.TokenStore
import me.meeshy.sdk.net.api.MessageApi
import me.meeshy.sdk.net.rawApiCall
import me.meeshy.sdk.socket.SocketManager
import me.meeshy.sdk.sync.DeliveryReceiptSender
import timber.log.Timber

/** Rapatrie un post social nommé par un push dans le cache du fil (couture : le dépôt de stories l'implémente). */
fun interface PushPostPrefetcher {
    suspend fun prefetch(postId: String)
}

/**
 * Le préchargement d'un push (miroir de `NSEDataSync` + `NSEMessagePrePersister`, iOS) : quand un message ARRIVE, il est
 * rapatrié et inséré dans Room SANS remplacement (contenu ORIGINAL et langue d'origine, jamais la traduction ; horloge
 * serveur), le post d'une notification sociale rejoint le cache, et l'accusé de remise part. Un message que la socket
 * vivante a déjà remis ne coûte ni lecture ni accusé (#26650).
 *
 * Fail-closed : rien ne s'écrit sans utilisateur connecté ; une conversation chiffrée de bout en bout refuse un message
 * en clair ; une conversation verrouillée par code (ou dont le verrou est illisible) ne rapatrie pas son message. Tout échec est avalé : le préchargement est une avance, jamais un prérequis (le fil se rafraîchit à l'ouverture).
 */
@Singleton
class PushPrefetchRepository @Inject constructor(
    private val database: MeeshyDatabase,
    private val clock: CacheClock,
    private val signal: ConversationRefreshSignal,
    private val messageApi: MessageApi,
    private val receipts: DeliveryReceiptSender,
    private val connection: SocketManager,
    private val posts: PushPostPrefetcher,
    private val tokenStore: TokenStore,
    private val lockStore: ConversationLockStore = InMemoryConversationLockStore(),
) {

    suspend fun prefetch(payload: PushPayload) {
        if (!tokenStore.isAuthenticated || tokenStore.userId == null) return
        val locked = payload.conversationId?.let { lockStore.sealsContentOf(it) } == true
        val capabilities = liveCapabilities()
        val held = capabilities.isNotEmpty() && swallowing("message déjà reçu") { holdsDelivered(payload) } == true
        val plan = PushPrefetchPolicy.plan(
            payload,
            conversationLocked = locked,
            messageHeld = held,
            liveCapabilities = capabilities,
        )
        plan.message?.let { swallowing("message") { prefetchMessage(it, payload) } }
        plan.postId?.let { swallowing("post") { posts.prefetch(it) } }
        plan.deliveryReceipt?.let { swallowing("accusé de remise") { receipts.acknowledge(it.conversationId) } }
    }

    /** Les capacités survivent à la coupure de la connexion qui les a annoncées : elles ne valent que socket ouverte. */
    private fun liveCapabilities(): Set<String> =
        if (connection.isConnected) connection.serverCapabilities.value else emptySet()

    /**
     * Le message est en base autrement que par CE push : la ligne minimale que son pré-enregistrement vient d'écrire
     * ([MinimalMessageSeed]) ne prouve aucune remise.
     */
    private suspend fun holdsDelivered(payload: PushPayload): Boolean {
        val messageId = payload.messageId ?: return false
        val held = MessageIdReconciliation.locate(database, messageId) ?: return false
        val seeded = MinimalMessageSeed.fromPush(payload)?.toApiMessage()
        return seeded == null || held.payload != MessageEntityFactory.cached(seeded, held.cachedAt).payload
    }

    private suspend fun prefetchMessage(ref: PushMessageRef, payload: PushPayload) {
        val response = when (val result = rawApiCall { messageApi.listAround(ref.conversationId, ref.messageId) }) {
            is NetworkResult.Success -> result.data
            is NetworkResult.Failure -> return
        }
        val served = response.data?.firstOrNull { it.id == ref.messageId }?.takeIf { response.success } ?: return
        val row = MessageEntityFactory.cached(
            message = served,
            cachedAt = clock.nowMillis(),
            conversationId = ref.conversationId,
            threadEncrypted = EndToEndRegime.isEndToEnd(payload.conversationEncryptionMode),
        )
        val inserted = database.withTransaction {
            if (MessageIdReconciliation.locate(database, ref.messageId) != null) return@withTransaction false
            database.messageDao().insertIfAbsent(listOf(row)).any { it != IGNORED }
        }
        if (inserted) signal.notify(setOf(ref.conversationId))
    }

    private suspend fun <T> swallowing(what: String, block: suspend () -> T): T? =
        try {
            block()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            Timber.w(failure, "Préchargement du push (%s) en échec", what)
            null
        }

    private companion object {
        const val IGNORED = -1L
    }
}
