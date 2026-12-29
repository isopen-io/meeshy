package me.meeshy.sdk.composer

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import dagger.hilt.android.qualifiers.ApplicationContext
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import javax.inject.Inject
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.withContext
import me.meeshy.core.common.IoDispatcher
import me.meeshy.sdk.model.MimeTypeResolver
import me.meeshy.sdk.model.composer.PendingAttachmentType

/** Nom, type et taille d'une source choisie, lus sans copier son contenu. */
data class AttachmentSourceInfo(
    val fileName: String?,
    val mimeType: String,
    val sizeBytes: Long,
)

/** Une source copiée dans le dossier de travail, avec ce que sa vignette a appris. */
data class IngestedFile(
    val localPath: String,
    val sizeBytes: Long,
    val thumbnail: AttachmentThumbnail? = null,
)

/**
 * Copie les pièces choisies dans un dossier de travail privé (le grant de l'URI source
 * expire) — port du `ComposerFileImporter` iOS. Un échec se rend par `null`, jamais par
 * une pièce fantôme : l'appelant décide du message.
 */
interface AttachmentIngesting {
    suspend fun describe(uri: Uri): AttachmentSourceInfo
    suspend fun ingest(uri: Uri, id: String, info: AttachmentSourceInfo): IngestedFile?

    /** La même copie, qui dit la part faite (0 à 1) quand la source annonce sa taille (#23875). */
    suspend fun ingest(uri: Uri, id: String, info: AttachmentSourceInfo, onProgress: (Float) -> Unit): IngestedFile? = ingest(uri, id, info)
    suspend fun ingestBytes(bytes: ByteArray, id: String, fileName: String?, mimeType: String): IngestedFile?
    suspend fun readBytes(path: String): ByteArray?

    /** Le fichier de travail [path] tel qu'il part à la file d'envoi — adossé au fichier, jamais lu en mémoire ; `null` s'il a disparu. */
    suspend fun uploadItem(path: String, fileName: String, mimeType: String): me.meeshy.sdk.media.MediaUploadItem?
    suspend fun delete(paths: Collection<String>)
}

class AttachmentIngestor @Inject constructor(
    @ApplicationContext private val context: Context,
    @IoDispatcher private val ioDispatcher: CoroutineDispatcher,
    private val thumbnailer: AttachmentThumbnailing,
) : AttachmentIngesting {

    private val workDir: File get() = File(context.cacheDir, WORK_DIR_NAME).also { it.mkdirs() }

    override suspend fun describe(uri: Uri): AttachmentSourceInfo = withContext(ioDispatcher) {
        val resolver = context.contentResolver
        var name: String? = null
        var size = 0L
        runCatching {
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)
                ?.use { cursor ->
                    if (!cursor.moveToFirst()) return@use
                    val nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    val sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE)
                    if (nameIndex >= 0) name = cursor.getString(nameIndex)
                    if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) size = cursor.getLong(sizeIndex)
                }
        }
        val resolvedName = name?.trim()?.takeIf { it.isNotEmpty() } ?: uri.lastPathSegment?.takeIf { it.isNotBlank() }
        val declared = runCatching { resolver.getType(uri) }.getOrNull()
        AttachmentSourceInfo(
            fileName = resolvedName,
            mimeType = MimeTypeResolver.resolve(declared, resolvedName.orEmpty()),
            sizeBytes = size,
        )
    }

    override suspend fun ingest(uri: Uri, id: String, info: AttachmentSourceInfo): IngestedFile? = ingest(uri, id, info) {}

    override suspend fun ingest(uri: Uri, id: String, info: AttachmentSourceInfo, onProgress: (Float) -> Unit): IngestedFile? =
        withContext(ioDispatcher) {
            val target = targetFile(id, info.fileName)
            val copied = runCatching {
                val input = context.contentResolver.openInputStream(uri) ?: return@runCatching false
                input.use { source -> target.outputStream().use { copy(source, it, info.sizeBytes, onProgress) } }
                true
            }.getOrDefault(false)
            if (!copied || target.length() == 0L) {
                target.delete()
                return@withContext null
            }
            finish(target, id, info.mimeType)
        }

    override suspend fun ingestBytes(bytes: ByteArray, id: String, fileName: String?, mimeType: String): IngestedFile? =
        withContext(ioDispatcher) {
            if (bytes.isEmpty()) return@withContext null
            val target = targetFile(id, fileName)
            val written = runCatching { target.writeBytes(bytes) }.isSuccess
            if (!written) {
                target.delete()
                return@withContext null
            }
            finish(target, id, mimeType)
        }

    override suspend fun readBytes(path: String): ByteArray? =
        withContext(ioDispatcher) { runCatching { File(path).readBytes() }.getOrNull() }

    override suspend fun uploadItem(path: String, fileName: String, mimeType: String): me.meeshy.sdk.media.MediaUploadItem? =
        withContext(ioDispatcher) {
            File(path).takeIf { it.isFile }?.let { me.meeshy.sdk.media.MediaUploadItem.onDisk(it, fileName, mimeType) }
        }

    override suspend fun delete(paths: Collection<String>) {
        if (paths.isEmpty()) return
        withContext(ioDispatcher) { paths.forEach { runCatching { File(it).delete() } } }
    }

    private fun copy(source: InputStream, target: OutputStream, total: Long, onProgress: (Float) -> Unit) {
        val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
        var done = 0L
        while (true) {
            val read = source.read(buffer)
            if (read < 0) return
            target.write(buffer, 0, read)
            done += read
            if (total > 0) onProgress((done.toFloat() / total).coerceAtMost(1f))
        }
    }

    private suspend fun finish(target: File, id: String, mimeType: String): IngestedFile {
        val type = PendingAttachmentType.forMime(mimeType)
        val thumbnail = thumbnailer.thumbnail(target, type, workDir, id)
        return IngestedFile(target.path, target.length(), thumbnail)
    }

    private fun targetFile(id: String, fileName: String?): File {
        val safe = fileName.orEmpty().substringAfterLast('/').replace(Regex("[^A-Za-z0-9._-]"), "_").take(MAX_NAME)
        return File(workDir, "${id}_${safe.ifEmpty { "attachment" }}")
    }

    private companion object {
        const val WORK_DIR_NAME = "composer-pending"
        const val MAX_NAME = 80
    }
}
