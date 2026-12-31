package me.meeshy.app.stories

import android.net.Uri
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.media.MediaUploadSource
import me.meeshy.sdk.media.previewModel
import me.meeshy.sdk.model.UploadedMedia
import me.meeshy.ui.component.media.ComposerVideoFrame

/** Ce qui représente un média du compositeur à l'écran : sa vignette servie, l'image elle-même, ou l'image d'une vidéo. */
internal object ComposerPicture {

    fun of(media: UploadedMedia, apiBaseUrl: String?, atMs: Long = 0): Any = when {
        !media.isVideo || !media.thumbnailUrl.isNullOrBlank() -> ComposerMediaAddress.preview(media, apiBaseUrl)
        else -> ComposerVideoFrame(ComposerMediaAddress.of(media.url, apiBaseUrl), atMs)
    }

    /** Un envoi en attente : son fichier, ou pour une vidéo gardée sur l'appareil l'image de son début. */
    fun of(item: MediaUploadItem, atMs: Long = 0): Any? {
        if (!item.mimeType.startsWith(VIDEO, ignoreCase = true)) return item.previewModel
        val file = (item.source as? MediaUploadSource.OnDisk)?.file ?: return null
        return ComposerVideoFrame(Uri.fromFile(file).toString(), atMs)
    }

    private val UploadedMedia.isVideo: Boolean get() = mimeType.startsWith(VIDEO, ignoreCase = true)

    private const val VIDEO = "video"
}
