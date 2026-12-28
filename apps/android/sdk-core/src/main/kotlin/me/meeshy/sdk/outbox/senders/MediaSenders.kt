package me.meeshy.sdk.outbox.senders

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoMap
import kotlinx.serialization.json.Json
import me.meeshy.core.database.entity.OutboxEntity
import me.meeshy.sdk.e2ee.EndToEndRegimeLedger
import me.meeshy.sdk.media.KernelPieceRetry
import me.meeshy.sdk.media.MediaBlobStore
import me.meeshy.sdk.media.MediaOnlineOnly
import me.meeshy.sdk.media.MediaRefusal
import me.meeshy.sdk.media.MediaRepository
import me.meeshy.sdk.media.MediaServerUnavailable
import me.meeshy.sdk.media.MediaUploadProgressLedger
import me.meeshy.sdk.media.MediaUploadSender
import me.meeshy.sdk.media.TusUploadRepository
import me.meeshy.sdk.media.UploadedAttachmentIds
import me.meeshy.sdk.media.TusUploadExtras
import me.meeshy.sdk.model.media.TusUploadContext
import me.meeshy.sdk.model.media.UploadProvenance
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.network.NetworkMonitor
import me.meeshy.sdk.outbox.ConversationModeReader
import me.meeshy.sdk.outbox.MediaUploadPayload
import me.meeshy.sdk.outbox.OutboxKind
import me.meeshy.sdk.outbox.OutboxKindHandler
import me.meeshy.sdk.outbox.OutboxKindKey
import me.meeshy.sdk.outbox.OutboxPlaintextAdmission
import me.meeshy.sdk.outbox.OutboxRepository
import me.meeshy.sdk.outbox.SendResult
import javax.inject.Inject

/**
 * `UPLOAD_MEDIA`: uploads the durably-stored blob (resumable TUS when the row carries a
 * known upload context, the legacy attachment upload otherwise) and drops the bytes once
 * they are delivered.
 *
 * A PUBLICATION's bytes (post, reel, story, status — [PUBLICATION_CONTEXTS]) stay on the
 * device after a failure (#13417): the author's work is only gone once the server confirmed
 * it or the author discarded it, so a refused or exhausted upload keeps them for a retry
 * from « Publications non envoyées » — the explicit discard ([me.meeshy.sdk.media.MediaUploadQueue.cancel])
 * is what drops them. A chat or comment upload keeps its old rule: its bytes leave with
 * the row once it is no longer retryable.
 *
 * A chat upload names its conversation to the gateway ([MediaUploadPayload.conversationId], #13820), which never STORES
 * the piece of an end-to-end conversation (the bytes already on the wire are received, then dropped). That refusal is
 * final, like a refused message ([PlaintextRefusal]): the conversation is learned end-to-end and the row fails at once;
 * a conversation the GATEWAY does not find (404 [ConversationModeReader.GATEWAY_NOT_FOUND_CODE]) fails at once too. A raw
 * 404 from a proxy (Traefik while the gateway restarts) is retried, its bytes kept. A chat upload exhausted because its
 * conversation's mode could not be read ([OutboxPlaintextAdmission.isModeUnconfirmed]) keeps its bytes for « Réessayer ».
 *
 * A piece taken out of the Kernel never waits for the network ([MediaOnlineOnly], #26549): without one, it fails at once.
 * With one, it gets the few tries of any upload, then fails, saying so when the server did not answer
 * ([MediaServerUnavailable], #26580). Its bytes are kept for « Réessayer » each time. A server that says no ends it at the
 * first try ([MediaRefusal]): its bytes leave with it.
 *
 * A piece that lands is bridged from its upload's `cmid` to the server id the gateway gave it ([UploadedAttachmentIds],
 * #15969): what follows the piece across its acknowledgement — the voice-note player — finds it under its new name.
 * The bridge is written BEFORE the piece leaves the progress ledger (#16133): a bubble of several pieces reads the
 * landed ones there, and would otherwise fall back to zero for an instant at the end of each.
 *
 * The small photos of one bubble leave in ONE request ([MessagePhotoUploading], #26656): each row still settles in its turn.
 */
public class UploadMediaHandler @Inject constructor(
    private val mediaBlobStore: MediaBlobStore,
    private val mediaRepository: MediaRepository,
    private val tusUploadRepository: TusUploadRepository,
    private val json: Json,
    private val progressLedger: MediaUploadProgressLedger,
    private val regimes: EndToEndRegimeLedger = EndToEndRegimeLedger.None,
    private val acknowledged: UploadedAttachmentIds = UploadedAttachmentIds(),
    /** Sans défaut : une pièce du Kernel ne se dit « sans réseau » que si le réseau manque vraiment. */
    private val network: NetworkMonitor,
    private val photos: MessagePhotoUploading = MessagePhotoUploading.None,
) : OutboxKindHandler {

    override suspend fun send(row: OutboxEntity): SendResult {
        val item = mediaBlobStore.get(row.cmid, row.ownerId)
        val payload = payloadOf(row)
        val context = contextOf(payload)
        var failure: ApiError? = null
        val result = try {
            val outcome = if (context != null) {
                MediaUploadSender.send(item, refusal = { failure = it.error; null }) {
                    tusUploadRepository.upload(it, context, extras = TusUploadExtras(provenance = provenanceOf(payload))) { sent, total ->
                        progressLedger.report(row.cmid, sent, total)
                    }
                }
            } else {
                val destination = payload?.conversationId?.takeIf { it.isNotBlank() }
                MediaUploadSender.send(item, refusal = { failure = it.error; destinationRefusal(it, destination) }) {
                    photos.upload(row, it)
                        ?: mediaRepository.upload(listOf(it), destination, provenanceOf(payload)) { sent, total -> progressLedger.report(row.cmid, sent, total) }
                }
            }
            if (outcome is SendResult.SuccessWithId) acknowledged.record(row.cmid, outcome.producedId)
            if (item?.memoryOnly == true) outcome.withoutWaiting(row, failure) else outcome
        } finally {
            progressLedger.clear(row.cmid)
        }
        if (result.dropsBytes(context)) {
            mediaBlobStore.remove(row.cmid)
        }
        return result
    }

    override suspend fun onExhausted(row: OutboxEntity) {
        if (contextOf(payloadOf(row)) in PUBLICATION_CONTEXTS) return
        if (OutboxPlaintextAdmission.isModeUnconfirmed(row.lastError) || KernelPieceRetry.keepsBytes(row.lastError)) return
        mediaBlobStore.remove(row.cmid)
    }

    private fun destinationRefusal(failure: NetworkResult.Failure, destination: String?): SendResult? {
        PlaintextRefusal.of(failure, destination, regimes)?.let { return it }
        if (destination == null || !ConversationModeReader.isGatewayNotFound(failure.error.httpStatus, failure.error.code)) return null
        return SendResult.PermanentFailure(OutboxPlaintextAdmission.REASON_CONVERSATION_UNREACHABLE)
    }

    /**
     * Une pièce du Kernel n'attend jamais le réseau : sans lui, elle échoue tout de suite. Avec lui, un refus du serveur est sa
     * fin dès le premier essai ([MediaRefusal]) ; tout autre échec a droit à quelques essais, et le dernier garde ses octets
     * pour « Réessayer », en disant que le serveur n'a pas répondu quand [failure] le montre (#26580).
     */
    private fun SendResult.withoutWaiting(row: OutboxEntity, failure: ApiError?): SendResult {
        if (this !is SendResult.TransientFailure && this !is SendResult.TransportFailure) return this
        val refusal = MediaRefusal.of(failure)
        return when {
            refusal != null -> SendResult.PermanentFailure(refusal)
            !network.isOnline.value -> SendResult.PermanentFailure(MediaOnlineOnly.REASON)
            row.attempts + 1 < OutboxRepository.MAX_ATTEMPTS -> SendResult.TransientFailure
            MediaServerUnavailable.isSaidBy(failure) -> SendResult.PermanentFailure(MediaServerUnavailable.REASON)
            else -> SendResult.PermanentFailure(KernelPieceRetry.REASON)
        }
    }

    private fun SendResult.dropsBytes(context: TusUploadContext?): Boolean = when (this) {
        is SendResult.Success, is SendResult.SuccessWithId, is SendResult.Cancelled -> true
        is SendResult.TransientFailure, is SendResult.TransportFailure, is SendResult.Deferred -> false
        is SendResult.PermanentFailure -> context !in PUBLICATION_CONTEXTS && !KernelPieceRetry.keepsBytes(reason)
    }

    /**
     * A blank payload (every row enqueued before [MediaUploadPayload] existed, and every
     * still-legacy chat-attachment enqueue) means "no TUS context" — not a decode failure,
     * so it never takes the permanent-failure path a genuinely malformed payload does.
     */
    private fun payloadOf(row: OutboxEntity): MediaUploadPayload? =
        row.payload.takeIf { it.isNotBlank() }
            ?.let { runCatching { json.decodeFromString<MediaUploadPayload>(it) }.getOrNull() }

    private fun provenanceOf(payload: MediaUploadPayload?): UploadProvenance = payload?.provenance ?: UploadProvenance.NONE

    private fun contextOf(payload: MediaUploadPayload?): TusUploadContext? =
        payload?.uploadContext?.let { TusUploadContext.fromWire(it) }

    private companion object {
        val PUBLICATION_CONTEXTS = setOf(TusUploadContext.POST, TusUploadContext.STORY, TusUploadContext.STATUS)
    }
}

@Module
@InstallIn(SingletonComponent::class)
public interface MediaSendersModule {

    @Binds
    @IntoMap
    @OutboxKindKey(OutboxKind.UPLOAD_MEDIA)
    public fun uploadMedia(handler: UploadMediaHandler): OutboxKindHandler

    @Binds
    public fun messagePhotos(uploader: MessagePhotoUploader): MessagePhotoUploading
}
