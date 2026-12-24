package me.meeshy.sdk.e2ee.libsignal

import androidx.room.withTransaction
import java.time.Instant
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.serialization.encodeToString
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.core.database.dao.MessageDao
import me.meeshy.core.e2ee.E2eeWire
import me.meeshy.core.e2ee.render.EndToEndPlaintextOverlay
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.conversation.LocalSendState
import me.meeshy.sdk.conversation.MessageEntityFactory
import me.meeshy.sdk.e2ee.PlaintextErasureLedger
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.ApiMessageSender
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.MessageEffects
import me.meeshy.sdk.model.MessageEffectsEncoder
import me.meeshy.sdk.model.media.TusUploadMetadata
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.e2ee.piece.EndToEndPieceStore
import me.meeshy.sdk.outbox.OutboxIds
import me.meeshy.sdk.outbox.OutboxKind
import me.meeshy.sdk.outbox.OutboxLanes
import me.meeshy.sdk.outbox.OutboxMutation
import me.meeshy.sdk.outbox.OutboxRepository
import me.meeshy.sdk.session.SessionRepository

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
) : EndToEndThreadAccess, EndToEndContentSending {

    override suspend fun sendText(
        conversationId: String,
        peerUserId: String,
        text: String,
        language: String?,
        sender: MeeshyUser,
        replyToId: String?,
        effects: MessageEffects,
    ): String = send(conversationId, peerUserId, EndToEndDraft(text, language, replyToId), sender, effects, clientMessageId = null)

    override suspend fun send(
        conversationId: String,
        peerUserId: String,
        draft: EndToEndDraft,
        sender: MeeshyUser,
        effects: MessageEffects,
        clientMessageId: String?,
    ): String {
        require(clientMessageId == null || OutboxIds.isValidCid(clientMessageId)) { "clientMessageId must be a cid_ id" }
        if (clientMessageId != null && messageDao.find(clientMessageId) != null) return clientMessageId
        val cid = clientMessageId ?: OutboxIds.cid()
        val now = clock.nowMillis()
        val content = draft.sealedIn(conversationId, cid, now)
        val applied = MessageEffectsEncoder.encode(effects, Instant.ofEpochMilli(now))
        check(runtime.remember(sender.id, content, listOf(cid))) { "end-to-end plaintext could not be kept on this device" }
        val optimistic = ApiMessage(
            id = cid,
            conversationId = conversationId,
            senderId = sender.id,
            content = E2eeWire.CONTENT_PLACEHOLDER,
            originalLanguage = draft.language,
            replyToId = draft.replyToId,
            createdAt = Instant.ofEpochMilli(now).toString(),
            sender = ApiMessageSender(userId = sender.id, displayName = sender.displayName, username = sender.username, avatar = sender.avatar),
            clientMessageId = cid,
            attachments = draft.attachments.flatMap { it.blobIds }.map(::opaqueRow),
            effectFlags = applied.effectFlags,
            isBlurred = applied.isBlurred,
            isViewOnce = applied.isViewOnce,
            expiresAt = applied.expiresAt,
            isEncrypted = true,
            encryptionMode = E2eeWire.MODE,
        )
        database.withTransaction {
            messageDao.upsertAll(listOf(MessageEntityFactory.local(optimistic, now, LocalSendState.SENDING, threadEncrypted = true)))
        }
        outboxRepository.enqueue(
            OutboxMutation(
                kind = OutboxKind.SEND_E2EE_MESSAGE,
                lane = OutboxLanes.forMessage(conversationId),
                targetId = conversationId,
                payload = MeeshyApi.json.encodeToString(
                    EndToEndSendPayload(conversationId, peerUserId, cid, effects.takeIf { it != MessageEffects() }, draft.mayTurnReadable),
                ),
                cmid = cid,
            ),
        )
        return cid
    }

    /** Ce que Room garde d'une pièce scellée : son blob opaque, comme la passerelle le servira. */
    private fun opaqueRow(blobId: String) = ApiMessageAttachment(
        id = blobId, mimeType = TusUploadMetadata.E2EE_BLOB_MIME_TYPE, isEncrypted = true, encryptionMode = E2eeWire.MODE,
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
