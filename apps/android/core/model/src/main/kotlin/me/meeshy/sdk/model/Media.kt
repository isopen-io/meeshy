package me.meeshy.sdk.model

import kotlinx.serialization.Serializable

/**
 * A successfully uploaded media item — the domain value a composer references
 * when attaching media to a story or post. Its [id] is the gateway attachment id
 * used as a `mediaId` in `CreateStoryRequest.mediaIds`; [url] is the access URL.
 * Image/video metadata ([width]/[height]/[durationMs]/[thumbnailUrl]) is surfaced
 * when present so a preview can render at the correct aspect/length.
 *
 * Port of iOS `AttachmentUploader`'s upload response, but carries the [id] (which
 * iOS discards, since it references media by URL) because stories reference media
 * by id.
 */
@Serializable
data class UploadedMedia(
    val id: String,
    val url: String,
    val mimeType: String,
    val fileSize: Long,
    val width: Int?,
    val height: Int?,
    val durationMs: Long?,
    val thumbnailUrl: String?,
)

/**
 * Wire envelope for `POST /attachments/upload` — `{ attachments: [...] }`, and [failed] (absent before 2026-12-25) naming by
 * its rank each piece whose processing failed and that the gateway did not keep.
 */
@Serializable
data class MediaUploadResponse(
    val attachments: List<MediaAttachmentWire> = emptyList(),
    val failed: List<FailedPiece> = emptyList(),
) {
    @Serializable
    data class FailedPiece(val index: Int = -1, val code: String? = null)

    /**
     * What each of the [count] files sent became, rank for rank: `null` for a piece that was not kept, and for every piece
     * when the answer does not say which one is missing — a file is never given the identifier of another.
     */
    fun byRank(count: Int): List<UploadedMedia?> {
        val lost = failed.mapTo(mutableSetOf()) { it.index }
        val kept = (0 until count).filterNot { it in lost }
        if (kept.size != attachments.size) return List(count) { null }
        val served = kept.zip(attachments).toMap()
        return List(count) { rank -> served[rank]?.toUploadedMedia() }
    }
}

/** Ce qu'on lit de `GET /attachments/:id/metadata` : où est la pièce, et si le serveur la garde chiffrée. */
@Serializable
data class AttachmentMetadataResponse(val attachment: Piece = Piece()) {
    @Serializable
    data class Piece(val fileUrl: String? = null, val isEncrypted: Boolean? = null)
}

/**
 * Wire shape of one uploaded attachment (a subset of `messageAttachmentSchema`).
 * Only the id matters for referencing; every field is defaulted/nullable so a
 * sparse gateway payload never fails decoding.
 */
@Serializable
data class MediaAttachmentWire(
    val id: String = "",
    val fileUrl: String? = null,
    val mimeType: String? = null,
    val fileSize: Long? = null,
    val width: Int? = null,
    val height: Int? = null,
    val duration: Long? = null,
    val thumbnailUrl: String? = null,
)

/** Octet-stream fallback when the gateway omits (or blanks) a MIME type. */
const val DEFAULT_MEDIA_MIME_TYPE: String = "application/octet-stream"

/**
 * Maps a wire attachment to its domain [UploadedMedia], or `null` when the
 * payload can't be used to reference media: a blank [id] (can't be a `mediaId`)
 * or a blank/absent [fileUrl] (nothing to display). A blank [mimeType] collapses
 * to [DEFAULT_MEDIA_MIME_TYPE]; a negative [fileSize] collapses to `0`; blank
 * thumbnail and zero-or-negative dimensions/duration collapse to `null` so a
 * preview never renders a degenerate value.
 */
fun MediaAttachmentWire.toUploadedMedia(): UploadedMedia? {
    val mediaId = id.takeIf { it.isNotBlank() } ?: return null
    val mediaUrl = fileUrl?.takeIf { it.isNotBlank() } ?: return null
    return UploadedMedia(
        id = mediaId,
        url = mediaUrl,
        mimeType = mimeType?.takeIf { it.isNotBlank() } ?: DEFAULT_MEDIA_MIME_TYPE,
        fileSize = fileSize?.takeIf { it >= 0 } ?: 0L,
        width = width?.takeIf { it > 0 },
        height = height?.takeIf { it > 0 },
        durationMs = duration?.takeIf { it > 0 },
        thumbnailUrl = thumbnailUrl?.takeIf { it.isNotBlank() },
    )
}
