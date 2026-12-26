package me.meeshy.app.kernel

import androidx.annotation.StringRes
import androidx.compose.ui.graphics.vector.ImageVector
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import me.meeshy.core.kernel.kept.KernelKeptShape
import me.meeshy.feature.kernel.R
import me.meeshy.sdk.model.isoToEpochMillisOrNull
import me.meeshy.ui.icons.MeeshyIcons

/** Ce qu'une ligne dit d'un message sans texte. */
@StringRes
internal fun keptKind(messageType: String): Int = when (messageType.lowercase(Locale.ROOT)) {
    "image" -> R.string.kernel_kept_kind_image
    "video" -> R.string.kernel_kept_kind_video
    "audio" -> me.meeshy.ui.R.string.media_voice_message
    "location" -> R.string.kernel_kept_kind_location
    "poll" -> R.string.kernel_kept_kind_poll
    "sticker" -> R.string.kernel_kept_kind_sticker
    "file" -> R.string.kernel_kept_kind_file
    else -> R.string.kernel_kept_kind_text
}

internal fun keptIcon(messageType: String): ImageVector = when (messageType.lowercase(Locale.ROOT)) {
    "image" -> MeeshyIcons.PhotoFilled
    "video" -> MeeshyIcons.Video
    "audio" -> MeeshyIcons.Waveform
    "location" -> MeeshyIcons.LocationFilled
    "poll" -> MeeshyIcons.ChartBar
    "sticker" -> MeeshyIcons.EmojiFilled
    "file" -> MeeshyIcons.Document
    else -> MeeshyIcons.ChatBubble
}

/** Où va le message, avec ce qu'il porte. */
@StringRes
internal fun keptGoesTo(shape: KernelKeptShape): Int = when (shape) {
    KernelKeptShape.Text -> R.string.kernel_kept_goes_text
    KernelKeptShape.Photo -> R.string.kernel_kept_goes_photo
    KernelKeptShape.Video -> R.string.kernel_kept_goes_video
    KernelKeptShape.Voice -> R.string.kernel_kept_goes_voice
    KernelKeptShape.File -> R.string.kernel_kept_goes_file
    is KernelKeptShape.Several -> R.string.kernel_kept_goes_several
}

/** La date d'un instant gardé, à l'heure de l'appareil ; le texte tel quel s'il ne se lit pas. */
internal fun keptInstant(instant: String, zone: ZoneId = ZoneId.systemDefault(), locale: Locale = Locale.getDefault()): String {
    val at = isoToEpochMillisOrNull(instant) ?: return instant
    return DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT).withLocale(locale).format(Instant.ofEpochMilli(at).atZone(zone))
}
