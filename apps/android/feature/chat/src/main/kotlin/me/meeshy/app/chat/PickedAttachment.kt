package me.meeshy.app.chat

import android.content.ContentResolver
import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import java.io.File
import me.meeshy.sdk.media.MediaIntake
import me.meeshy.sdk.media.MediaUploadSource
import me.meeshy.sdk.model.composer.ComposerAttachmentLimits

/** Un média ou un document choisi, copié dans le cache privé : son fichier, son nom affiché et le type que l'appareil déclare. */
internal data class PickedAttachment(
    val file: File,
    val fileName: String,
    val mimeType: String?,
) {
    /** Les octets, pour une IMAGE à retoucher seulement : un média plus gros reste sur son fichier. */
    val bytes: ByteArray get() = file.readBytes()
}

/** [readPickedAttachment] hors du fil principal ; l'appelant annulé (écran quitté), la copie s'arrête et quitte le disque (#26814). */
internal suspend fun takePickedAttachment(context: Context, uri: Uri): PickedAttachment? =
    MediaIntake.whileWanted<PickedAttachment>({ it.file.delete() }) { wanted -> readPickedAttachment(context, uri, wanted) }

/**
 * Copie EN FLUX ([MediaIntake]) le média ou le document choisi dans le sélecteur du système. `null` si le flux ne s'ouvre
 * pas (accès retiré, document supprimé) ou dépasse le plafond d'envoi ([ComposerAttachmentLimits.MAX_UPLOAD_BYTES]) : la
 * copie s'arrête au premier octet de trop, une longue vidéo n'entre jamais entière en mémoire.
 */
internal fun readPickedAttachment(context: Context, uri: Uri, wanted: () -> Boolean = { true }): PickedAttachment? {
    val resolver = context.contentResolver
    val fileName = queryDisplayName(resolver, uri) ?: uri.lastPathSegment ?: "attachment"
    val mimeType = resolver.getType(uri)
    val item = runCatching {
        resolver.openInputStream(uri)?.use {
            MediaIntake.copy(it, context.cacheDir, fileName, mimeType.orEmpty(), ComposerAttachmentLimits.MAX_UPLOAD_BYTES, wanted = wanted)
        }
    }.getOrNull() ?: return null
    val file = (item.source as? MediaUploadSource.OnDisk)?.file ?: return null
    return PickedAttachment(file = file, fileName = fileName, mimeType = mimeType)
}

private fun queryDisplayName(resolver: ContentResolver, uri: Uri): String? =
    runCatching {
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
            if (!cursor.moveToFirst()) return@use null
            val index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
            if (index >= 0) cursor.getString(index) else null
        }
    }.getOrNull()
