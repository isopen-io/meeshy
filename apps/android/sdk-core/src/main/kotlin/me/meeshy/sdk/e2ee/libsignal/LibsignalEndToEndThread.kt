package me.meeshy.sdk.e2ee.libsignal

import androidx.room.withTransaction
import java.time.Instant
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.serialization.encodeToString
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.core.database.dao.MessageDao
import me.meeshy.core.database.entity.MessageEntity
import me.meeshy.core.e2ee.E2eeWire
import me.meeshy.core.e2ee.content.E2eeContent
import me.meeshy.core.e2ee.render.EndToEndPlaintextOverlay
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.conversation.LocalSendState
import me.meeshy.sdk.conversation.MessageEntityFactory
import me.meeshy.sdk.e2ee.PlaintextErasureLedger
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageSender
import me.meeshy.sdk.model.ContentOrigin
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.MessageEffects
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.e2ee.piece.EndToEndPieceStore
import me.meeshy.sdk.outbox.OutboxIds
import me.meeshy.sdk.outbox.OutboxKind
import me.meeshy.sdk.outbox.OutboxEnqueueResult
import me.meeshy.sdk.outbox.OutboxLanes
import me.meeshy.sdk.outbox.OutboxMutation
import me.meeshy.sdk.outbox.OutboxRepository
import me.meeshy.sdk.session.SessionRepository
import timber.log.Timber

/**
 * L'envoi et la lecture d'un fil chiffré de bout en bout sur libsignal (#14591).
 *
 * **Le clair ne touche ni Room ni la file d'envoi** (loi `EndToEndDiskPlaintextLaw`, iOS #12999 ; la base Room n'est pas
 * chiffrée) : il est rangé au coffre E2EE sous le `cid_` AVANT que la bulle n'existe ; la bulle optimiste ne porte que
 * `[Encrypted]`, et la ligne d'outbox (`SEND_E2EE_MESSAGE`) ne porte que la conversation, le correspondant et le `cid_`.
 * Le scellement se fait à l'envoi, sur la liste d'appareils du moment (Sesame) : une ligne rejouée après un 409 ou hors
 * ligne rechiffre, jamais un chiffré périmé.
 */
@Singleton
internal class LibsignalEndToEndThread @Inject constructor(
    private val runtime: EndToEndMessagingRuntime,
    private val session: SessionRepository,
    private val database: MeeshyDatabase,
    private val messageDao: MessageDao,
    private val outboxRepository: OutboxRepository,
    private val clock: CacheClock,
    private val erasures: PlaintextErasureLedger,
    private val gestures: EndToEndGestures,
    private val pieces: EndToEndPieceStore,
) : EndToEndThreadAccess {

    override suspend fun sendText(
        conversationId: String,
        peerUserId: String,
        text: String,
        language: String?,
        sender: MeeshyUser,
        replyToId: String?,
        effects: MessageEffects,
        origin: ContentOrigin?,
    ): String = queue(conversationId, peerUserId, text, language, sender, replyToId, effects, sealedOnly = false, origin = origin)

    override suspend fun sendSealedOnly(
        conversationId: String,
        peerUserId: String,
        text: String,
        language: String?,
        sender: MeeshyUser,
    ): String = queue(conversationId, peerUserId, text, language, sender, replyToId = null, MessageEffects(), sealedOnly = true)

    override suspend fun keepUnsent(conversationId: String, text: String, language: String?, sender: MeeshyUser): Boolean {
        val cid = OutboxIds.cid()
        val now = clock.nowMillis()
        val content = E2eeContent.compose(text, language, null, conversationId, cid, now)
        if (!runtime.remember(sender.id, content, listOf(cid))) return false
        return try {
            messageDao.upsertAll(listOf(sealedBubble(conversationId, cid, language, sender, null, now, LocalSendState.FAILED)))
            true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            Timber.w("e2ee unsent text not kept: %s", failure.javaClass.simpleName)
            // Sans bulle, le clair ne reste pas au coffre.
            if (!runtime.erase(sender.id, listOf(cid))) erasures.recordNamed(listOf(cid))
            false
        }
    }

    private suspend fun queue(
        conversationId: String,
        peerUserId: String,
        text: String,
        language: String?,
        sender: MeeshyUser,
        replyToId: String?,
        effects: MessageEffects,
        sealedOnly: Boolean,
        origin: ContentOrigin? = null,
    ): String {
        val cid = OutboxIds.cid()
        val now = clock.nowMillis()
        val content = E2eeContent.compose(text, language, replyToId, conversationId, cid, now, origin = origin)
        check(runtime.remember(sender.id, content, listOf(cid))) { "end-to-end plaintext could not be kept on this device" }
        database.withTransaction {
            messageDao.upsertAll(listOf(sealedBubble(conversationId, cid, language, sender, replyToId, now, LocalSendState.SENDING)))
        }
        val mutation = OutboxMutation(
            kind = OutboxKind.SEND_E2EE_MESSAGE,
            lane = OutboxLanes.forMessage(conversationId),
            targetId = conversationId,
            payload = MeeshyApi.json.encodeToString(
                EndToEndSendPayload(conversationId, peerUserId, cid, effects.takeIf { it != MessageEffects() }, sealedOnly),
            ),
            cmid = cid,
        )
        val accepted = try {
            outboxRepository.tryEnqueue(mutation) is OutboxEnqueueResult.Accepted
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            Timber.w("e2ee send not queued: %s", failure.javaClass.simpleName)
            false
        }
        if (!accepted) {
            // Audit #22297 — une ligne refusée ne laisse ni bulle « en cours » pour toujours, ni clair au coffre.
            withdrawUnqueued(sender.id, cid)
            error("end-to-end send could not be queued")
        }
        return cid
    }

    private suspend fun withdrawUnqueued(userId: String, cid: String) {
        messageDao.deleteByIds(listOf(cid))
        if (!runtime.erase(userId, listOf(cid))) erasures.recordNamed(listOf(cid))
    }

    /** La bulle optimiste d'un envoi scellé : Room n'en porte que le littéral. */
    private fun sealedBubble(
        conversationId: String,
        cid: String,
        language: String?,
        sender: MeeshyUser,
        replyToId: String?,
        now: Long,
        state: LocalSendState,
    ): MessageEntity = MessageEntityFactory.local(
        ApiMessage(
            id = cid,
            conversationId = conversationId,
            senderId = sender.id,
            content = E2eeWire.CONTENT_PLACEHOLDER,
            originalLanguage = language,
            replyToId = replyToId,
            createdAt = Instant.ofEpochMilli(now).toString(),
            sender = ApiMessageSender(userId = sender.id, displayName = sender.displayName, username = sender.username, avatar = sender.avatar),
            clientMessageId = cid,
            isEncrypted = true,
            encryptionMode = E2eeWire.MODE,
        ),
        now,
        state,
        threadEncrypted = true,
    )

    override fun perform(conversationId: String, peerUserId: String, gesture: EndToEndGesture): Deferred<Boolean> =
        gestures.perform(conversationId, peerUserId, gesture)

    override suspend fun forgetHiddenForMe(messageIds: Collection<String>) = erasures.recordNamed(messageIds)

    override fun overlay(conversationId: String, stream: Flow<CacheResult<List<LocalMessage>>>): Flow<CacheResult<List<LocalMessage>>> =
        combine(stream, runtime.plaintextVersion) { result, _ -> result }
            .map { result -> project(conversationId, result) }
            .flowOn(Dispatchers.IO)

    private suspend fun project(conversationId: String, result: CacheResult<List<LocalMessage>>): CacheResult<List<LocalMessage>> {
        val userId = session.currentUserId ?: return result
        return when (result) {
            is CacheResult.Fresh -> result.copy(value = projected(userId, conversationId, result.value))
            is CacheResult.Stale -> result.copy(value = projected(userId, conversationId, result.value))
            is CacheResult.Syncing -> result.copy(value = result.value?.let { projected(userId, conversationId, it) })
            CacheResult.Empty -> result
            is CacheResult.Failed -> result.copy(value = result.value?.let { projected(userId, conversationId, it) })
        }
    }

    /**
     * Le clair de chaque message à sa place, ou la raison pour laquelle il n'est pas là (#18983). La projection LIT le
     * coffre et n'en retire rien (#24341) : l'échéance et le `consumedByMe` d'une ligne viennent de la passerelle, qui
     * ferait sinon effacer un clair en les déclarant. Un clair ne part que par la file durable ([PlaintextErasureLedger]),
     * sur un geste de cet appareil ou un signal authentifié.
     */
    private suspend fun projected(userId: String, conversationId: String, messages: List<LocalMessage>): List<LocalMessage> {
        val candidates = messages.filter { EndToEndPlaintextOverlay.isCandidate(it.message) }
        val keys = candidates.flatMap { EndToEndPlaintextOverlay.keysOf(it.message, userId) }.distinct()
        if (keys.isEmpty()) return messages
        val entries = runtime.plaintexts(userId, keys)
        return messages.map { local -> local.copy(message = EndToEndPlaintextOverlay.apply(local.message, entries, conversationId, userId, pieces)) }
    }
}
