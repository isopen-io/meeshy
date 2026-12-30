package me.meeshy.app.chat

import android.app.DownloadManager
import android.content.ContentValues
import android.content.Context
import android.os.Build
import android.os.Environment
import android.net.Uri
import android.provider.MediaStore
import androidx.core.content.FileProvider
import androidx.core.net.toUri
import java.io.File
import java.io.IOException
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.flowOn
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.channelFlow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.last
import kotlinx.coroutines.withContext
import javax.inject.Inject
import javax.inject.Singleton
import me.meeshy.sdk.media.LocalMediaCaches
import me.meeshy.sdk.media.MediaFetcher
import me.meeshy.sdk.media.MediaGoneException
import me.meeshy.sdk.media.MediaHttpException
import me.meeshy.sdk.media.MediaSaveLedgers
import me.meeshy.sdk.media.SharedTransferCancelledException
import me.meeshy.sdk.model.GallerySaveRequest
import me.meeshy.sdk.model.MediaFingerprint
import me.meeshy.sdk.model.MediaSaveLedger
import me.meeshy.sdk.model.MediaSaveOutcome
import me.meeshy.sdk.model.MediaStoreWrite

/**
 * **Reçoit une pièce de la conversation, pour l'ouvrir, la partager ou l'enregistrer.** Les octets passent par
 * [MediaFetcher], l'entonnoir des médias : une pièce déjà reçue se rend sans réseau, un téléchargement coupé reprend où il
 * s'était arrêté (#26837, #26861), et le fichier rejoint le cache borné que les réglages mesurent et vident.
 *
 * Une autre application ne reçoit qu'un prêt du `FileProvider`, jamais un chemin. Ce que la passerelle interdit de garder
 * (`no-store`) n'est qu'une copie temporaire. Seul « Enregistrer » sous Android 8 et 9 passe encore par le
 * `DownloadManager` du système, qui écrit lui-même dans le dossier public.
 */
@Singleton
class FileAttachmentDownloader @Inject constructor(
    @ApplicationContext private val context: Context,
    private val media: MediaFetcher,
) {
    private val downloadManager: DownloadManager
        get() = context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager

    /** Prête un fichier du cache à une autre app, sous le nom qu'il doit y porter (remplacé par les témoins). */
    internal var lend: (File, String) -> Uri = { file, name -> FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file, name) }

    /** La pièce est-elle déjà sur l'appareil, entière ? Ne touche jamais le réseau. */
    suspend fun isHere(url: String, mimeType: String): Boolean =
        withContext(Dispatchers.IO) { media.isHere(LocalMediaCaches.categoryOf(url, mimeType), url) }

    /** « Ouvrir » ou « Partager » un fichier : il reste dans le cache, d'où il se rouvre hors ligne. */
    fun download(url: String, fileName: String, mimeType: String): Flow<FileAttachmentDownloadState> = receiving { report ->
        val fetched = media.fetch(LocalMediaCaches.categoryOf(url, mimeType), url, onProgress = report)
        val name = PublicDownloadName.safe(fileName, mimeType)
        val shown = if (fetched.persisted) fetched.file else temporaryCopy(name).also { fetched.file.moveInto(it) }
        FileAttachmentDownloadState.Completed(localUri = lend(shown, name).toString(), mimeType = mimeType)
    }

    /**
     * **« Partager » une photo ou une vidéo** (#25206) : une copie temporaire, prêtée par le `FileProvider` de l'application
     * comme le fait le plein écran — ni fichier laissé dans les téléchargements du système, ni notification de fin. Une
     * seule copie à la fois ; un échec n'en laisse aucune.
     */
    fun copyForShare(url: String, fileName: String, mimeType: String): Flow<FileAttachmentDownloadState> = receiving { report ->
        val name = PublicDownloadName.safe(fileName, mimeType)
        val copy = temporaryCopy(name)
        try {
            withPiece(url, mimeType, report) { it.copyTo(copy, overwrite = true) }
        } catch (failure: Throwable) {
            copy.delete()
            throw failure
        }
        FileAttachmentDownloadState.Completed(localUri = lend(copy, name).toString(), mimeType = mimeType)
    }

    /** Une réception, de son départ à sa fin ; abandonner le flux l'arrête, et ce qui est déjà reçu attend la suivante. */
    private fun receiving(
        failureOf: (Throwable) -> FileAttachmentDownloadFailure = ::transferFailureOf,
        deliver: suspend (report: (Long, Long) -> Unit) -> FileAttachmentDownloadState,
    ): Flow<FileAttachmentDownloadState> = channelFlow {
        send(FileAttachmentDownloadState.InProgress(progressPercent = null))
        val terminal = try {
            deliver { received, expected ->
                trySend(FileAttachmentDownloadState.InProgress(FileAttachmentDownloadProgress.percentOf(received, expected)))
            }
        } catch (stopped: SharedTransferCancelledException) {
            FileAttachmentDownloadState.Failed(failureOf(stopped))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            FileAttachmentDownloadState.Failed(failureOf(failure))
        }
        send(terminal)
    }.flowOn(Dispatchers.IO)

    private fun transferFailureOf(cause: Throwable): FileAttachmentDownloadFailure = when (cause) {
        is MediaGoneException -> FileAttachmentDownloadFailure.Expired
        is MediaHttpException -> FileAttachmentDownloadFailure.ServerError
        is IOException, is SharedTransferCancelledException -> FileAttachmentDownloadFailure.NetworkError
        else -> FileAttachmentDownloadFailure.ServerError
    }

    /** Les octets de la pièce, le temps de [use] : ceux qu'un cache de l'appareil a déjà, sinon ceux de l'entonnoir. */
    private suspend fun <T> withPiece(url: String, mimeType: String, report: (Long, Long) -> Unit, use: suspend (File) -> T): T {
        val held = File(File(context.cacheDir, SAVE_STAGING_DIR).apply { mkdirs() }, UUID.randomUUID().toString())
        try {
            if (runCatching { LocalMediaCaches.copyInto(url, mimeType, held) }.getOrDefault(false)) return use(held)
        } finally {
            held.delete()
        }
        val fetched = media.fetch(LocalMediaCaches.categoryOf(url, mimeType), url, onProgress = report)
        try {
            return use(fetched.file)
        } finally {
            if (!fetched.persisted) fetched.file.delete()
        }
    }

    /** La seule copie temporaire prêtée : la suivante l'efface. */
    private fun temporaryCopy(name: String): File {
        val folder = File(context.cacheDir, SHARED_MEDIA_DIR).apply { mkdirs() }
        folder.listFiles()?.forEach { it.delete() }
        return File(folder, name)
    }

    private fun File.moveInto(target: File) {
        if (renameTo(target)) return
        copyTo(target, overwrite = true)
        delete()
    }

    /**
     * **« Enregistrer » pour de vrai** (#13494) : la pièce atterrit dans les Téléchargements PUBLICS, sous un nom nettoyé
     * et libre de collision, et seul un fichier réellement écrit termine en [FileAttachmentDownloadState.Completed].
     * Dès l'API 29, `MediaStore.Downloads` (aucune permission) ; en 26–28, le dossier public par le
     * `DownloadManager` (l'appelant a obtenu `WRITE_EXTERNAL_STORAGE` au geste). Toute impossibilité est un
     * [FileAttachmentDownloadFailure.SaveFailed] — jamais un succès annoncé.
     */
    fun save(
        url: String,
        fileName: String,
        mimeType: String,
        request: GallerySaveRequest = GallerySaveRequest.IF_ABSENT,
    ): Flow<FileAttachmentDownloadState> =
        when (PublicDownloadsRoute.of(Build.VERSION.SDK_INT)) {
            PublicDownloadsRoute.SCOPED -> saveScoped(url, PublicDownloadName.safe(fileName, mimeType), mimeType, request)
            PublicDownloadsRoute.LEGACY -> saveLegacy(url, PublicDownloadName.safe(fileName, mimeType), mimeType)
        }

    private fun saveLegacy(url: String, name: String, mimeType: String): Flow<FileAttachmentDownloadState> = flow {
        emit(FileAttachmentDownloadState.InProgress(progressPercent = null))
        val downloads = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
        val target = runCatching {
            downloads.mkdirs()
            PublicDownloadName.unique(name) { File(downloads, it).exists() }
        }.getOrNull()
        val downloadId = target?.let {
            runCatching {
                val request = DownloadManager.Request(url.toUri())
                    .setTitle(it)
                    .setMimeType(mimeType)
                    .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_ONLY_COMPLETION)
                    .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, it)
                    .setAllowedOverMetered(true)
                    .setAllowedOverRoaming(true)
                downloadManager.enqueue(request)
            }.getOrNull()
        }
        if (downloadId == null) {
            emit(FileAttachmentDownloadState.Failed(FileAttachmentDownloadFailure.SaveFailed))
            return@flow
        }
        var settled = false
        try {
            while (!settled) {
                val next = queryOnce(downloadId, mimeType)
                emit(next)
                settled = next is FileAttachmentDownloadState.Completed || next is FileAttachmentDownloadState.Failed
                if (!settled) delay(POLL_INTERVAL_MS)
            }
        } finally {
            if (!settled) runCatching { downloadManager.remove(downloadId) }
        }
    }

    /** Le registre d'empreintes de la galerie, partagé par tous les enregistrements (remplacé par les témoins). */
    internal var ledger: () -> MediaSaveLedger = { MediaSaveLedgers.shared(context) }

    /**
     * **Un fichier n'entre qu'une fois dans les Téléchargements** (#25143) : les octets sont reçus d'abord, leur
     * empreinte cherchée dans [ledger], et MediaStore n'est écrit que si le téléphone ne les a pas déjà.
     * Déjà présents, rien n'est écrit : [FileAttachmentDownloadState.AlreadyPresent] porte la copie, que seule la demande
     * explicite écrit ([GallerySaveRequest.COPY]) — jamais un « nom (1) » de plus.
     */
    private fun saveScoped(url: String, name: String, mimeType: String, request: GallerySaveRequest): Flow<FileAttachmentDownloadState> =
        receiving(failureOf = { FileAttachmentDownloadFailure.SaveFailed }) { report ->
            withPiece(url, mimeType, report) { piece ->
                val fingerprint = piece.inputStream().use(MediaFingerprint::of)
                val registry = ledger()
                var written: Uri? = null
                val outcome = registry.saveOnce(fingerprint, entry = null, request = request) {
                    val item = writeToDownloads(piece, name, mimeType)?.also { written = it }
                    if (item == null) MediaStoreWrite.Failed else MediaStoreWrite.Written(item.toString())
                }
                when (outcome) {
                    MediaSaveOutcome.SAVED -> FileAttachmentDownloadState.Completed(localUri = written.toString(), mimeType = mimeType)
                    MediaSaveOutcome.ALREADY_PRESENT -> FileAttachmentDownloadState.AlreadyPresent(
                        existingUri = registry.existingUri(fingerprint),
                        mimeType = mimeType,
                        saveCopy = { save(url, name, mimeType, GallerySaveRequest.COPY).last() is FileAttachmentDownloadState.Completed },
                    )
                    MediaSaveOutcome.FAILED -> FileAttachmentDownloadState.Failed(FileAttachmentDownloadFailure.SaveFailed)
                }
            }
        }

    private fun writeToDownloads(file: File, name: String, mimeType: String): Uri? {
        val resolver = context.contentResolver
        val pending = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            put(MediaStore.MediaColumns.MIME_TYPE, mimeType)
            put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val item = runCatching { resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, pending) }.getOrNull() ?: return null
        return try {
            val output = checkNotNull(resolver.openOutputStream(item)) { "stream" }
            output.use { sink -> file.inputStream().use { it.copyTo(sink) } }
            resolver.update(item, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
            item
        } catch (t: Exception) {
            runCatching { resolver.delete(item, null, null) }
            null
        }
    }

    private fun queryOnce(downloadId: Long, mimeType: String): FileAttachmentDownloadState {
        val query = DownloadManager.Query().setFilterById(downloadId)
        val (status, reason, bytesDownloaded, bytesTotal) = downloadManager.query(query).use { cursor ->
            if (!cursor.moveToFirst()) {
                return FileAttachmentDownloadState.Failed(FileAttachmentDownloadFailure.ServerError)
            }
            CursorRow(
                status = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS)),
                reason = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON)),
                bytesDownloaded = cursor.getLong(
                    cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR),
                ),
                bytesTotal = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES)),
            )
        }
        // Only asked for on success: `getUriForDownloadedFile` is the documented safe way to
        // obtain a grantable `content://` Uri for the completed download (see class doc).
        val localUri = if (status == DownloadManager.STATUS_SUCCESSFUL) {
            runCatching { downloadManager.getUriForDownloadedFile(downloadId)?.toString() }.getOrNull()
        } else {
            null
        }
        return FileAttachmentDownloadProgress.fromCursorColumns(
            status = status,
            reason = reason,
            bytesDownloaded = bytesDownloaded,
            bytesTotal = bytesTotal,
            localUri = localUri,
            mimeType = mimeType,
        )
    }

    private data class CursorRow(val status: Int, val reason: Int, val bytesDownloaded: Long, val bytesTotal: Long)

    private companion object {
        const val POLL_INTERVAL_MS = 250L
        const val SAVE_STAGING_DIR = "file-save"

        /** Le dossier que `res/xml/file_paths.xml` prête, partagé avec le plein écran. */
        const val SHARED_MEDIA_DIR = "shared-media"
    }
}
