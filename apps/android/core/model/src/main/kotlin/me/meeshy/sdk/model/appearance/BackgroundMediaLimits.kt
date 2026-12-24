package me.meeshy.sdk.model.appearance

import java.util.Locale

/**
 * Ce qu'un fichier choisi comme fond accepte (#26356) — miroir de `BACKGROUND_MEDIA_LIMITS` et de `refuseBackgroundMedia`
 * (`packages/shared/types/conversation-appearance.ts`). Un GIF ne s'arrête pas, un SVG est un document : ni l'un ni
 * l'autre n'est un fond.
 */
object BackgroundMediaLimits {
    private const val MEBIBYTE = 1024L * 1024L

    const val IMAGE_MAX_BYTES: Long = 10 * MEBIBYTE
    const val VIDEO_MAX_BYTES: Long = 25 * MEBIBYTE
    const val VIDEO_MAX_DURATION_MS: Long = 30_000

    val IMAGE_TYPES: Set<String> = setOf("image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "image/avif")
    val VIDEO_TYPES: Set<String> = setOf("video/mp4", "video/quicktime", "video/webm")

    /** Un conteneur coupé à trente secondes finit sur l'image suivante : cet écart n'est pas une vidéo trop longue. */
    private const val VIDEO_DURATION_SLACK_MS = 500L

    enum class Refusal(val wire: String) {
        UNSUPPORTED("unsupported"),
        IMAGE_TOO_LARGE("image-too-large"),
        VIDEO_TOO_LARGE("video-too-large"),
        VIDEO_TOO_LONG("video-too-long"),
    }

    /** `null` = admis. Une vidéo dont la durée est inconnue est refusée. */
    fun refusal(mimeType: String, bytes: Long, durationMs: Long?): Refusal? {
        val type = mimeType.substringBefore(';').trim().lowercase(Locale.ROOT)
        return when {
            bytes <= 0 -> Refusal.UNSUPPORTED
            type in IMAGE_TYPES -> Refusal.IMAGE_TOO_LARGE.takeIf { bytes > IMAGE_MAX_BYTES }
            type !in VIDEO_TYPES || durationMs == null || durationMs <= 0 -> Refusal.UNSUPPORTED
            durationMs > VIDEO_MAX_DURATION_MS + VIDEO_DURATION_SLACK_MS -> Refusal.VIDEO_TOO_LONG
            else -> Refusal.VIDEO_TOO_LARGE.takeIf { bytes > VIDEO_MAX_BYTES }
        }
    }
}
