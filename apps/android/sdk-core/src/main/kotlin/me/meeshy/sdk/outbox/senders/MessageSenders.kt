package me.meeshy.sdk.outbox.senders

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoMap
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import me.meeshy.core.database.entity.OutboxEntity
import me.meeshy.sdk.conversation.MessageMediaWriteBack
import me.meeshy.sdk.conversation.MessageRepository
import me.meeshy.sdk.conversation.ShareFanoutWriteBack
import me.meeshy.sdk.e2ee.EndToEndRegimeLedger
import me.meeshy.sdk.model.SendMessageRequest
import me.meeshy.sdk.model.SendOutcome
import me.meeshy.sdk.model.SendTransport
import me.meeshy.sdk.model.outbox.ReadListBounds
import me.meeshy.sdk.model.socket.SocketSendFallbackPolicy
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.ConsumeAfterReadRequest
import me.meeshy.sdk.net.api.EditMessageRequest
import me.meeshy.sdk.net.api.MessageApi
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.notification.FirstMessageAcceptedSignal
import me.meeshy.sdk.outbox.OutboxIds
import me.meeshy.sdk.outbox.OutboxKind
import me.meeshy.sdk.outbox.OutboxKindHandler
import me.meeshy.sdk.outbox.OutboxKindKey
import me.meeshy.sdk.outbox.OutboxPayloadGraft
import me.meeshy.sdk.outbox.OutboxPayloadGrafts
import me.meeshy.sdk.outbox.OutboxPlaintextAdmission
import me.meeshy.sdk.outbox.ConsumeAfterReadPayload
import me.meeshy.sdk.outbox.ConsumeViewOncePayload
import me.meeshy.sdk.outbox.PinPayload
import me.meeshy.sdk.outbox.SendAttemptRecorder
import me.meeshy.sdk.outbox.SendFailureClassifier
import me.meeshy.sdk.outbox.SendResult
import me.meeshy.sdk.outbox.toSendResult
import me.meeshy.sdk.outbox.withPayload
import me.meeshy.sdk.socket.MessageSocketOutcome
import me.meeshy.sdk.share.FanoutResolution
import me.meeshy.sdk.share.ShareFanoutOriginResolver
import me.meeshy.sdk.socket.MessageSocketSending
import javax.inject.Inject

/**
 * `SEND_MESSAGE`: posts the queued message, then reconciles the optimistic bubble with
 * the server copy. An exhausted send flips the bubble to its failed state. It owns the
 * graft that swaps an upload's placeholder `cmid` for the real attachment id.
 */
public class SendMessageHandler @Inject constructor(
    private val messageApi: MessageApi,
    private val messageRepository: MessageRepository,
    private val json: Json,
    private val ledger: EndToEndRegimeLedger = EndToEndRegimeLedger.None,
    private val firstMessageAccepted: FirstMessageAcceptedSignal = FirstMessageAcceptedSignal(),
    private val attempts: SendAttemptRecorder = SendAttemptRecorder.None,
    private val socketFallback: MessageSocketSending = MessageSocketSending.None,
) : OutboxKindHandler {

    override val payloadGraft: OutboxPayloadGraft =
        OutboxPayloadGrafts.firstOf(MessageMediaWriteBack::graft, ShareFanoutWriteBack::graft)

    override suspend fun send(row: OutboxEntity): SendResult =
        json.withPayload<SendMessageRequest>(row) { queued ->
            val request = when (val origin = fanoutOrigin(queued)) {
                is FanoutResolution.WaitingForOrigin -> return@withPayload SendResult.Deferred(
                    "Waiting for the share origin ${origin.clientMessageId} to be acknowledged",
                )
                is FanoutResolution.Ready -> queued.copy(copyAttachmentsFromMessageId = origin.serverMessageId)
                FanoutResolution.NotAFanout -> queued
            }
            val startedAt = System.currentTimeMillis()
            val result = apiCall { messageApi.send(row.targetId, request) }
            attempts.record(
                localId = row.cmid,
                transport = if (row.attempts > 0) SendTransport.OUTBOX else SendTransport.REST,
                startedAtMillis = startedAt,
                finishedAtMillis = System.currentTimeMillis(),
                outcome = if (result is NetworkResult.Success) SendOutcome.SUCCESS else SendOutcome.FAILURE,
                errorMessage = (result as? NetworkResult.Failure)?.error?.message,
            )
            when (result) {
                is NetworkResult.Success -> {
                    messageRepository.reconcileSent(row.cmid, result.data)
                    firstMessageAccepted.notifyAccepted()
                    SendResult.SuccessWithId(result.data.id)
                }
                is NetworkResult.Failure -> PlaintextRefusal.of(result, row.targetId, ledger)
                    ?: viaSocket(row, request, SendFailureClassifier.classify(result.error), result.error)
            }
        }

    /**
     * Une copie de pièces dont l'origine n'est plus un placeholder `cid_` greffé (ligne d'origine déjà acquittée et retirée
     * avant l'enfilage) se résout par le pont `cid -> id serveur` ; sans lui la ligne attend, jamais un identifiant fantôme.
     */
    private suspend fun fanoutOrigin(request: SendMessageRequest): FanoutResolution {
        val source = request.copyAttachmentsFromMessageId?.takeIf { it.isNotBlank() }
            ?: return FanoutResolution.NotAFanout
        if (!OutboxIds.isValidCid(source)) return FanoutResolution.Ready(source)
        return ShareFanoutOriginResolver.resolve(source, messageRepository.serverIdOf(source))
    }

    /**
     * Repli socket (iOS `sendViaSocketFallback`) : seulement pour un échec réseau / 5xx du REST, jamais un 4xx, avec le MÊME
     * `clientMessageId`. Un accusé réconcilie la bulle ; un refus définitif abandonne la ligne ; tout le reste rend le
     * résultat du REST (la ligne reste en file).
     */
    private suspend fun viaSocket(row: OutboxEntity, request: SendMessageRequest, rest: SendResult, error: ApiError): SendResult {
        if (rest is SendResult.PermanentFailure || !SocketSendFallbackPolicy.allowsFallback(error.httpStatus, error.code)) return rest
        val startedAt = System.currentTimeMillis()
        val outcome = socketFallback.send(row.targetId, request)
        if (outcome is MessageSocketOutcome.NotSent) return rest
        attempts.record(
            localId = row.cmid,
            transport = SendTransport.SOCKET_FALLBACK,
            startedAtMillis = startedAt,
            finishedAtMillis = System.currentTimeMillis(),
            outcome = if (outcome is MessageSocketOutcome.Acked) SendOutcome.SUCCESS else SendOutcome.FAILURE,
            errorMessage = (outcome as? MessageSocketOutcome.Refused)?.refusal?.message,
        )
        return when (outcome) {
            is MessageSocketOutcome.Acked -> {
                messageRepository.reconcileAcknowledged(row.cmid, outcome.ack)
                firstMessageAccepted.notifyAccepted()
                SendResult.SuccessWithId(outcome.ack.messageId)
            }
            is MessageSocketOutcome.Refused ->
                if (outcome.definitive) SendResult.PermanentFailure("Refused: ${outcome.refusal.code.orEmpty()}".trim()) else rest
            MessageSocketOutcome.NotSent, MessageSocketOutcome.Unanswered -> rest
        }
    }

    override suspend fun onExhausted(row: OutboxEntity) {
        messageRepository.markSendFailed(row.cmid, row.lastError)
    }
}

/**
 * `EDIT_MESSAGE`: patches the message content. The edit is optimistic (the text flips, its translations are
 * purged): an exhausted edit — refused for good once its window passed, the conversation closed or the daily limit
 * reached — reads the message back by its id (#18915), so the author stops seeing a text nobody else sees.
 */
public class EditMessageHandler @Inject constructor(
    private val messageApi: MessageApi,
    private val messageRepository: MessageRepository,
    private val json: Json,
    private val ledger: EndToEndRegimeLedger = EndToEndRegimeLedger.None,
) : OutboxKindHandler {

    override suspend fun send(row: OutboxEntity): SendResult =
        json.withPayload<EditMessageRequest>(row) { body ->
            val result = apiCall { messageApi.edit(row.targetId, body) }
            (result as? NetworkResult.Failure)?.let { PlaintextRefusal.of(it, PlaintextRefusal.laneConversation(row.lane), ledger) }
                ?: result.toSendResult()
        }

    override suspend fun onExhausted(row: OutboxEntity) {
        PlaintextRefusal.laneConversation(row.lane)?.let { messageRepository.refreshMessage(it, row.targetId) }
    }
}

/**
 * #13628 — la passerelle a refusé un CLAIR vers une conversation chiffrée de bout en bout (`E2EE_PLAINTEXT_REFUSED`, #11216) :
 * l'appareil l'ignorait (événement d'activation manqué). Il l'apprend aussitôt — aucune ligne suivante ne part en clair — et la
 * ligne est épuisée au lieu d'être renvoyée en clair à chaque essai.
 */
internal object PlaintextRefusal {
    const val CODE: String = "E2EE_PLAINTEXT_REFUSED"

    private const val MESSAGE_LANE_PREFIX: String = "message:"

    fun of(failure: NetworkResult.Failure, conversationId: String?, ledger: EndToEndRegimeLedger): SendResult? {
        if (failure.error.code != CODE) return null
        conversationId?.takeIf { it.isNotBlank() }?.let(ledger::learn)
        return SendResult.PermanentFailure(OutboxPlaintextAdmission.REASON_END_TO_END)
    }

    fun laneConversation(lane: String): String? =
        lane.takeIf { it.startsWith(MESSAGE_LANE_PREFIX) }?.removePrefix(MESSAGE_LANE_PREFIX)?.takeIf { it.isNotBlank() }
}

/**
 * `DELETE_MESSAGE`: deletes the message for everyone. Only an ACCEPTED deletion lets the end-to-end plaintext leave the
 * vault (#14656, iOS `confirmDeletion`). An exhausted deletion (refused in clear for an end-to-end conversation, #13790,
 * refused for good, or retries spent) reads the message back by its id (#18915) — wherever it sits in the thread: a
 * refresh of the conversation only reads its recent window — and its tombstone falls only when the server serves the
 * message alive; a read back that does not serve it confirms the deletion and erases its plaintext, and a refusal that
 * already said the target is gone (404, 410) never brings it back (#19047, [MessageRepository.settleRefusedDeletion]).
 */
public class DeleteMessageHandler @Inject constructor(
    private val messageApi: MessageApi,
    private val messageRepository: MessageRepository,
    private val ledger: EndToEndRegimeLedger = EndToEndRegimeLedger.None,
    /** Audit A1 — a settlement that finished is marked: [RefusedDeletionReplay] settles again only the others. */
    private val settledMarks: RefusedDeletionMarks = RefusedDeletionMarks.None,
) : OutboxKindHandler {

    override suspend fun send(row: OutboxEntity): SendResult {
        val result = apiCall { messageApi.delete(row.targetId) }.toSendResult(PlaintextRefusal.laneConversation(row.lane), ledger)
        if (result == SendResult.Success) messageRepository.confirmDeletion(row.targetId)
        return result
    }

    override suspend fun onExhausted(row: OutboxEntity) {
        settle(row, givesBackUnproven = true)
    }

    /**
     * Audit A1 — [RefusedDeletionReplay]'s settlement: decided only on a read that proves something (or a refusal that
     * said the target gone), never a blind give-back of a row the drainer may already have settled. `true` once decided.
     *
     * Audit D1/D3 — a row whose message is no longer marked deleted (an earlier settlement gave it back alive, and nothing
     * marked the row: marks did not exist yet, or the process died between) or whose message has a NEWER deletion waiting
     * in the queue (the tombstone it carries is that deletion's) is marked settled WITHOUT reading: nothing is left to
     * decide, and a read that served nothing (a history floor, #22313) must not erase a live message's plaintext nor lift
     * the newer deletion's tombstone. Not a decided settlement: `false`.
     */
    internal suspend fun replaySettlement(row: OutboxEntity, newerDeletionPending: Boolean = false): Boolean =
        withContext(NonCancellable) {
            settlementLock(row.cmid).withLock {
                when {
                    settledMarks.isSettled(row.cmid) -> false
                    newerDeletionPending || messageRepository.isMarkedDeleted(row.targetId) == false -> {
                        settledMarks.markSettled(row.cmid)
                        false
                    }
                    else -> settleLocked(row, givesBackUnproven = false)
                }
            }
        }

    /**
     * The drainer (a row exhausted a moment ago) and the replay (the session opening) can reach the same row together: the
     * settlements of ONE row run one after the other, and the replay, entering second, finds the row marked.
     */
    private suspend fun settle(row: OutboxEntity, givesBackUnproven: Boolean): Boolean = withContext(NonCancellable) {
        settlementLock(row.cmid).withLock { settleLocked(row, givesBackUnproven) }
    }

    private suspend fun settleLocked(row: OutboxEntity, givesBackUnproven: Boolean): Boolean {
        val settled = messageRepository.settleRefusedDeletion(
            PlaintextRefusal.laneConversation(row.lane),
            row.targetId,
            refusedAsGone = SendFailureClassifier.refusedAsGone(row.lastError),
            authorId = row.ownerId,
            givesBackUnproven = givesBackUnproven,
        )
        if (settled) settledMarks.markSettled(row.cmid)
        return settled
    }

    private companion object {
        /** Striped by cmid, process-wide: the drainer's handler and the replay's may be two instances, the lock is not. */
        val SETTLEMENT_LOCKS = Array(16) { Mutex() }

        fun settlementLock(cmid: String): Mutex = SETTLEMENT_LOCKS[Math.floorMod(cmid.hashCode(), SETTLEMENT_LOCKS.size)]
    }
}

/**
 * `PIN_MESSAGE`: pins the message in its conversation. An exhausted pin reads the message back by its id (#18915), so
 * the optimistic `pinnedAt` flip is reconciled with the server truth — a pinned message is often an old one, out of
 * the recent window a conversation refresh reads.
 */
public class PinMessageHandler @Inject constructor(
    private val messageApi: MessageApi,
    private val messageRepository: MessageRepository,
    private val json: Json,
    private val ledger: EndToEndRegimeLedger = EndToEndRegimeLedger.None,
) : OutboxKindHandler {

    override suspend fun send(row: OutboxEntity): SendResult =
        json.withPayload<PinPayload>(row) { payload ->
            apiCall { messageApi.pin(payload.conversationId, row.targetId) }.toSendResult(payload.conversationId, ledger)
        }

    override suspend fun onExhausted(row: OutboxEntity) {
        refreshPinnedMessage(json, messageRepository, row)
    }
}

/** `UNPIN_MESSAGE`: unpins the message; an exhausted unpin reconciles like [PinMessageHandler]. */
public class UnpinMessageHandler @Inject constructor(
    private val messageApi: MessageApi,
    private val messageRepository: MessageRepository,
    private val json: Json,
    private val ledger: EndToEndRegimeLedger = EndToEndRegimeLedger.None,
) : OutboxKindHandler {

    override suspend fun send(row: OutboxEntity): SendResult =
        json.withPayload<PinPayload>(row) { payload ->
            apiCall { messageApi.unpin(payload.conversationId, row.targetId) }.toSendResult(payload.conversationId, ledger)
        }

    override suspend fun onExhausted(row: OutboxEntity) {
        refreshPinnedMessage(json, messageRepository, row)
    }
}

/**
 * `CONSUME_AFTER_READ` (#13995) : la flamme-œil vue puis quittée disparaît chez ce lecteur — l'effet
 * local est déjà posé, le serveur l'applique à ses autres appareils (`message:expired`). Rien à défaire.
 */
public class ConsumeAfterReadHandler @Inject constructor(
    private val messageApi: MessageApi,
    private val json: Json,
) : OutboxKindHandler {

    override suspend fun send(row: OutboxEntity): SendResult =
        json.withPayload<ConsumeAfterReadPayload>(row) { payload ->
            apiCall { messageApi.consumeAfterRead(row.targetId, ConsumeAfterReadRequest(ReadListBounds.cappedIds(payload.messageIds))) }.toSendResult(row.targetId)
        }
}

/** `CONSUME_VIEW_ONCE` (#13995) : la vue unique lue et refermée consomme son compteur serveur. */
public class ConsumeViewOnceHandler @Inject constructor(
    private val messageApi: MessageApi,
    private val json: Json,
) : OutboxKindHandler {

    override suspend fun send(row: OutboxEntity): SendResult =
        json.withPayload<ConsumeViewOncePayload>(row) { payload ->
            apiCall { messageApi.consumeViewOnce(payload.conversationId, row.targetId) }.toSendResult(payload.conversationId)
        }
}

/** Reads the pinned or unpinned message back by its id, in the conversation its payload names; an unreadable payload reads nothing. */
private suspend fun refreshPinnedMessage(
    json: Json,
    messageRepository: MessageRepository,
    row: OutboxEntity,
) {
    runCatching { json.decodeFromString<PinPayload>(row.payload) }
        .getOrNull()
        ?.let { messageRepository.refreshMessage(it.conversationId, row.targetId) }
}

@Module
@InstallIn(SingletonComponent::class)
public interface MessageSendersModule {

    @Binds
    @IntoMap
    @OutboxKindKey(OutboxKind.SEND_MESSAGE)
    public fun sendMessage(handler: SendMessageHandler): OutboxKindHandler

    @Binds
    @IntoMap
    @OutboxKindKey(OutboxKind.EDIT_MESSAGE)
    public fun editMessage(handler: EditMessageHandler): OutboxKindHandler

    @Binds
    @IntoMap
    @OutboxKindKey(OutboxKind.DELETE_MESSAGE)
    public fun deleteMessage(handler: DeleteMessageHandler): OutboxKindHandler

    @Binds
    @IntoMap
    @OutboxKindKey(OutboxKind.PIN_MESSAGE)
    public fun pinMessage(handler: PinMessageHandler): OutboxKindHandler

    @Binds
    @IntoMap
    @OutboxKindKey(OutboxKind.UNPIN_MESSAGE)
    public fun unpinMessage(handler: UnpinMessageHandler): OutboxKindHandler

    @Binds
    @IntoMap
    @OutboxKindKey(OutboxKind.CONSUME_AFTER_READ)
    public fun consumeAfterRead(handler: ConsumeAfterReadHandler): OutboxKindHandler

    @Binds
    @IntoMap
    @OutboxKindKey(OutboxKind.CONSUME_VIEW_ONCE)
    public fun consumeViewOnce(handler: ConsumeViewOnceHandler): OutboxKindHandler
}
