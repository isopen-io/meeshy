package me.meeshy.sdk.outbox.senders

import kotlinx.serialization.json.Json
import me.meeshy.core.database.entity.OutboxEntity
import me.meeshy.sdk.media.MediaBlobStore
import me.meeshy.sdk.media.MediaRepository
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.media.MediaUploadProgressLedger
import me.meeshy.sdk.media.UploadPiece
import me.meeshy.sdk.model.UploadedMedia
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.outbox.MediaUploadPayload
import me.meeshy.sdk.outbox.OutboxKind
import me.meeshy.sdk.outbox.OutboxRepository
import javax.inject.Inject
import javax.inject.Singleton

/** What the photos sent with a row became; `null`: this one leaves on its own, by the ordinary upload. */
public fun interface MessagePhotoUploading {
    public suspend fun upload(row: OutboxEntity, item: MediaUploadItem): NetworkResult<List<UploadedMedia>>?

    public companion object {
        public val None: MessagePhotoUploading = MessagePhotoUploading { _, _ -> null }
    }
}

/**
 * The small photos of ONE bubble leave in one `POST /attachments/upload` (#26656) instead of one request each: the first row
 * drained takes the waiting photos of its bubble along, and each of the others finds its answer here when its turn comes.
 *
 * - Only photos of the same account, conversation and bubble travel together, up to [MAX_BYTES] and [MAX_PIECES]: a voice, a
 *   document, a Kernel piece and a heavy photo keep their own upload.
 * - A shared request that fails is never tried again as such: its photos then leave one by one, so that one refused file or a
 *   slow network never holds the others back. A refusal is judged at once on the first photo alone — the reason the author
 *   reads is that of its own file.
 * - Two passes of the queue can overlap: the photos a request takes along are held until it ends ([OutboxRepository.takingAlong]),
 *   so the other pass waits for them instead of sending them a second time, then settles them or sends them alone.
 * - What has landed is kept in memory only: after a process death the remaining rows upload their photo again.
 */
@Singleton
public class MessagePhotoUploader @Inject constructor(
    private val outbox: OutboxRepository,
    private val blobs: MediaBlobStore,
    private val media: MediaRepository,
    private val progress: MediaUploadProgressLedger,
    private val json: Json,
) : MessagePhotoUploading {

    private class Photo(val cmid: String, val item: MediaUploadItem, val payload: MediaUploadPayload)

    private val landed = boundedMap<UploadedMedia>()
    private val alone = boundedMap<Unit>()

    override suspend fun upload(row: OutboxEntity, item: MediaUploadItem): NetworkResult<List<UploadedMedia>>? {
        synchronized(landed) { landed.remove(row.cmid) }?.let { return NetworkResult.Success(listOf(it)) }
        val first = photoOf(row, item) ?: return null
        val companions = companionsOf(row, first)
        if (companions.isEmpty()) return null
        return outbox.takingAlong(companions.map { it.cmid }) { taken ->
            companions.filter { it.cmid in taken && mayJoin(it.cmid) }.takeIf { it.isNotEmpty() }?.let { send(listOf(first) + it) }
        }
    }

    private suspend fun send(group: List<Photo>): NetworkResult<List<UploadedMedia>>? {
        val first = group.first()
        try {
            val pieces = group.map { photo ->
                UploadPiece(photo.item, photo.payload.provenance) { sent, total -> progress.report(photo.cmid, sent, total) }
            }
            return when (val result = media.uploadTogether(pieces, first.payload.conversationId)) {
                is NetworkResult.Success -> settle(group, result.data)
                is NetworkResult.Failure -> result.takeIf { mayComeBack(it.error) }
            }
        } finally {
            val waiting = group.drop(1).filterNot { photo -> synchronized(landed) { photo.cmid in landed } }
            waiting.forEach { progress.clear(it.cmid) }
            synchronized(alone) { (waiting + first).forEach { alone[it.cmid] = Unit } }
        }
    }

    private fun settle(group: List<Photo>, uploaded: List<UploadedMedia?>): NetworkResult<List<UploadedMedia>>? {
        synchronized(landed) {
            group.zip(uploaded).drop(1).forEach { (photo, served) -> if (served != null) landed[photo.cmid] = served }
        }
        return uploaded.firstOrNull()?.let { NetworkResult.Success(listOf(it)) }
    }

    /** The photos still waiting that leave with [first], in the order they were picked, within the limits. */
    private suspend fun companionsOf(row: OutboxEntity, first: Photo): List<Photo> {
        var room = MAX_BYTES - first.item.sizeBytes
        val taken = mutableListOf<Photo>()
        for (candidate in outbox.pendingRows(OutboxKind.UPLOAD_MEDIA)) {
            if (taken.size + 1 >= MAX_PIECES) break
            if (candidate.cmid == row.cmid || candidate.ownerId != row.ownerId || candidate.cancelRequestedAt != null) continue
            val payload = payloadOf(candidate) ?: continue
            if (payload.conversationId != first.payload.conversationId || payload.messageCid != first.payload.messageCid) continue
            if (!mayJoin(candidate.cmid)) continue
            val photo = blobs.get(candidate.cmid, candidate.ownerId)?.let { photoOf(candidate, it) } ?: continue
            if (photo.item.sizeBytes > room) continue
            room -= photo.item.sizeBytes
            taken += photo
        }
        return taken
    }

    /** Neither landed nor bound to leave alone. Read AGAIN once the photos are held: another pass may have sent them while they were gathered. */
    private fun mayJoin(cmid: String): Boolean = synchronized(landed) { cmid !in landed } && synchronized(alone) { cmid !in alone }

    private fun photoOf(row: OutboxEntity, item: MediaUploadItem): Photo? {
        val payload = payloadOf(row)?.takeIf { it.uploadContext == null && !it.conversationId.isNullOrBlank() } ?: return null
        val isSmallPhoto = item.mimeType.startsWith("image/") && !item.memoryOnly && item.sizeBytes in 1..MAX_BYTES
        if (!isSmallPhoto || synchronized(alone) { row.cmid in alone }) return null
        return Photo(row.cmid, item, payload)
    }

    private fun payloadOf(row: OutboxEntity): MediaUploadPayload? =
        row.payload.takeIf { it.isNotBlank() }?.let { runCatching { json.decodeFromString<MediaUploadPayload>(it) }.getOrNull() }

    /** Cut, throttled or broken on the server's side: the row waits and comes back. Anything else is judged on the photo alone. */
    private fun mayComeBack(error: ApiError): Boolean =
        error.code == NETWORK_CODE || error.httpStatus?.let { it >= SERVER_ERROR || it in RETRYABLE_STATUSES } == true

    private fun <V> boundedMap(): MutableMap<String, V> = object : LinkedHashMap<String, V>() {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, V>): Boolean = size > MEMORY
    }

    internal companion object {
        /** Beyond this, a slow network would not deliver the body within the minute the proxy gives it (#26630). */
        const val MAX_BYTES: Long = 3L * 1024L * 1024L
        const val MAX_PIECES: Int = 30
        const val MEMORY: Int = 120
        const val NETWORK_CODE = "NETWORK"
        const val SERVER_ERROR = 500
        val RETRYABLE_STATUSES = setOf(408, 429)
    }
}
