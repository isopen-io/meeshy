package me.meeshy.app.chat.export

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.core.content.FileProvider
import java.io.File
import java.util.TimeZone
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import me.meeshy.sdk.media.MediaUploadItem

/** Le fichier d'une sortie animée : son type, son extension et l'album qui le reçoit. */
internal enum class CardMotionFormat(val mime: String, val extension: String) {
    VIDEO("video/mp4", "mp4"),
    GIF("image/gif", "gif"),
    ;

    val directory: String get() = if (this == VIDEO) Environment.DIRECTORY_MOVIES else Environment.DIRECTORY_PICTURES
    val collection: Uri get() = if (this == VIDEO) MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI
}

/**
 * Ce que « Enregistrer » et « Partager » font d'une carte qui s'anime. Tout se fabrique sur l'appareil ; le nom du fichier est un
 * horodatage et ne dit rien du contenu. Annuler efface ce qui était commencé.
 */
internal object CardMotionOutput {
    private const val ALBUM = "Meeshy"

    /** Enregistre la carte dans l'album « Meeshy ». */
    suspend fun saveToGallery(context: Context, job: CardMotionJob, format: CardMotionFormat, onProgress: (Double) -> Unit): Result<Unit> = attempt {
        val file = encoded(context, job, format, onProgress)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) saveScoped(context, file, format) else saveLegacy(context, file, format)
        } finally {
            file.delete()
        }
    }

    /** Le FICHIER, jamais un lien : la feuille de partage le reçoit comme une vidéo ou une image. */
    suspend fun share(context: Context, job: CardMotionJob, format: CardMotionFormat, chooserTitle: String, onProgress: (Double) -> Unit): Result<Unit> = attempt {
        val file = encoded(context, job, format, onProgress)
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        val send = Intent(Intent.ACTION_SEND)
            .setType(format.mime)
            .putExtra(Intent.EXTRA_STREAM, uri)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        val chooser = Intent.createChooser(send, chooserTitle)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        withContext(Dispatchers.Main) { context.startActivity(chooser) }
    }

    /** L'animation pour l'écran d'envoi (#26305) : l'encodeur écrit un fichier, qui s'efface dès que ses octets sont en mémoire. */
    suspend fun item(context: Context, job: CardMotionJob, format: CardMotionFormat, onProgress: (Double) -> Unit): Result<MediaUploadItem> = withContext(Dispatchers.IO) {
        runCatching {
            val file = File(CardMediaFiles.root(context.cacheDir), "${UUID.randomUUID()}.${format.extension}")
            try {
                file.parentFile?.mkdirs()
                CardMotionEncoder.encode(job, gif = format == CardMotionFormat.GIF, target = file, onProgress = onProgress)
                MediaUploadItem(file.readBytes(), fileName(format), format.mime)
            } finally {
                file.delete()
            }
        }.onFailure { if (it is CancellationException) throw it }
    }

    /** Un échec se rend ; une annulation remonte, elle n'est pas un échec. */
    private suspend fun attempt(work: suspend () -> Unit): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching { work() }.onFailure { if (it is CancellationException) throw it }
    }

    private suspend fun encoded(context: Context, job: CardMotionJob, format: CardMotionFormat, onProgress: (Double) -> Unit): File {
        val directory = File(context.cacheDir, "shared-media").apply { mkdirs() }
        directory.listFiles()?.forEach { it.delete() }
        return File(directory, fileName(format)).also { CardMotionEncoder.encode(job, gif = format == CardMotionFormat.GIF, target = it, onProgress = onProgress) }
    }

    private fun saveScoped(context: Context, file: File, format: CardMotionFormat) {
        val resolver = context.contentResolver
        val pending = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, file.name)
            put(MediaStore.MediaColumns.MIME_TYPE, format.mime)
            put(MediaStore.MediaColumns.RELATIVE_PATH, "${format.directory}/$ALBUM")
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val item = checkNotNull(resolver.insert(format.collection, pending)) { "insert" }
        try {
            checkNotNull(resolver.openOutputStream(item)) { "stream" }.use { out -> file.inputStream().use { it.copyTo(out) } }
            resolver.update(item, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
        } catch (t: Throwable) {
            resolver.delete(item, null, null)
            throw t
        }
    }

    @Suppress("DEPRECATION")
    private fun saveLegacy(context: Context, file: File, format: CardMotionFormat) {
        val album = File(Environment.getExternalStoragePublicDirectory(format.directory), ALBUM).apply { mkdirs() }
        val target = File(album, file.name)
        try {
            file.copyTo(target, overwrite = true)
            val values = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, target.name)
                put(MediaStore.MediaColumns.MIME_TYPE, format.mime)
                put(MediaStore.MediaColumns.DATA, target.absolutePath)
            }
            checkNotNull(context.contentResolver.insert(format.collection, values)) { "insert" }
        } catch (t: Throwable) {
            target.delete()
            throw t
        }
    }

    internal fun fileName(format: CardMotionFormat): String {
        val now = System.currentTimeMillis()
        return CardSubjects.fileName(now, TimeZone.getDefault().getOffset(now) / 1000).removeSuffix(".png") + ".${format.extension}"
    }
}
