package me.meeshy.sdk.media

import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import me.meeshy.sdk.model.media.TusUploadContext
import me.meeshy.sdk.model.media.UploadProvenance
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.outbox.MediaUploadPayload
import me.meeshy.sdk.outbox.OutboxIds
import me.meeshy.sdk.outbox.OutboxKind
import me.meeshy.sdk.outbox.OutboxLanes
import me.meeshy.sdk.outbox.OutboxMutation
import me.meeshy.sdk.outbox.OutboxRepository
import me.meeshy.sdk.session.AccountClosedException
import me.meeshy.sdk.session.AccountTicket
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Durably enqueues a media upload (ARCHITECTURE.md §5; ADR-006) — the enqueue half
 * of the producer side of the upload→publish chain.
 *
 * The bytes are written to the durable [MediaBlobStore] **first**, then an
 * `UPLOAD_MEDIA` row is enqueued on the dedicated [OutboxLanes.MEDIA] lane. Both
 * are keyed by the **same** `cmid`, which is also returned: a caller (the story
 * composer) enqueues a publish that `dependsOn` this cmid and carries it as the
 * placeholder media id, so once the upload delivers a real id the drainer grafts
 * it into the waiting publish. Writing the blob before the row guarantees a queued
 * upload always has its bytes — the row never exists without them.
 *
 * A stateless building block: it persists exactly what the `MEDIA`-lane sender
 * consumes and decides nothing about *when* an upload should be queued (that is the
 * composer's product rule). Surpasses iOS, which uploads synchronously and cannot
 * queue a media attachment while offline.
 */
@Singleton
class MediaUploadQueue @Inject constructor(
    private val blobStore: MediaBlobStore,
    private val outboxRepository: OutboxRepository,
) {
    /**
     * Durably queues [item] for upload, tagged with [context]. Returns the `cmid`
     * shared by the stored blob and the outbox row — the dependency key a dependent
     * publish references.
     *
     * [context] threads through to the drain sender ([MediaUploadPayload], read by
     * `OutboxFlushWorker`'s `UPLOAD_MEDIA` sender) so a retried upload uses the
     * *same* upload path the eager attempt would have: a `null` context (the
     * default — every pre-existing caller, e.g. chat attachments) uploads via
     * `MediaRepository`/`POST /attachments/upload` unchanged; a caller that durably
     * queues **post/story/status/comment** media (e.g. `StoryMediaUploader`'s own
     * offline fallback) must pass its [TusUploadContext] so the retry produces a
     * `PostMedia` row too — the same wire-format correctness [TusUploadRepository]
     * gives the eager path, extended to the durable one.
     *
     * [conversationId] names the chat conversation a message attachment is destined for, so
     * the outbox's end-to-end guard withholds the bytes even before the message row exists
     * (#12956). [messageCid] names the bubble the piece belongs to, so a retry can find it again (#16168).
     *
     * The blob and the row belong to the account of the gesture's ticket when one is installed (#13558), else to the
     * account signed in when this call BEGAN (#13555): if that account closes while
     * the octets are being sealed, neither is kept and [AccountClosedException] is thrown — a media picked by A never
     * leaves as B, however long the write took.
     */
    suspend fun enqueue(
        item: MediaUploadItem,
        context: TusUploadContext? = null,
        conversationId: String? = null,
        messageCid: String? = null,
        provenance: UploadProvenance = UploadProvenance.NONE,
    ): String = OutboxIds.cmid().also { enqueueAs(it, item, context, conversationId, messageCid, provenance) }

    /**
     * [enqueue] under a [cmid] the caller already gave the media: the story composer names a media the moment it lands,
     * sends it in the background, and only hands it to the queue when that send fails or a publication must wait on it —
     * the placeholder already riding in the slide stays its dependency key.
     */
    suspend fun enqueueAs(
        cmid: String,
        item: MediaUploadItem,
        context: TusUploadContext? = null,
        conversationId: String? = null,
        messageCid: String? = null,
        provenance: UploadProvenance = UploadProvenance.NONE,
    ) {
        val ticket = blobStore.currentTicket()
        val declared = provenance.orKindOf(item)
        blobStore.put(cmid, item, ticket)
        try {
            val payload = MediaUploadPayload(
                context?.wire,
                conversationId,
                messageCid,
                declared.declaredOrigin,
                declared.audioKind?.wire,
                declared.declaredVoicemailCallId,
            )
            enqueueRow(cmid, payload, ticket)
        } catch (failure: Exception) {
            withContext(NonCancellable) { blobStore.remove(cmid) }
            throw failure
        }
    }

    private suspend fun enqueueRow(cmid: String, payload: MediaUploadPayload, ticket: AccountTicket?) {
        outboxRepository.enqueue(
            OutboxMutation(
                kind = OutboxKind.UPLOAD_MEDIA,
                lane = OutboxLanes.MEDIA,
                targetId = cmid,
                payload = if (payload == MediaUploadPayload()) "" else MeeshyApi.json.encodeToString(payload),
                cmid = cmid,
            ),
            ticket,
        )
    }

    /**
     * The account a gesture belongs to, taken when the user ACTS (#13558): the screen installs it around the work that
     * precedes [enqueue] ([me.meeshy.sdk.session.withAccountTicket]), so a copy or a compression finished after another
     * account signed in is dropped instead of queued under it. `null` when the queue is not fenced.
     */
    fun ticket(): AccountTicket? = blobStore.ticket()

    /**
     * The mirror of [enqueue]: a user removing a still-queued media before it
     * uploads. Drops the `UPLOAD_MEDIA` row first (so the drainer stops picking it
     * up) then its stored bytes, leaving no orphaned row that would upload to an
     * unreferenced media. Unknown [cmid]s are inert — both layers tolerate absence.
     */
    suspend fun cancel(cmid: String) {
        outboxRepository.discard(cmid)
        blobStore.remove(cmid)
    }
}
