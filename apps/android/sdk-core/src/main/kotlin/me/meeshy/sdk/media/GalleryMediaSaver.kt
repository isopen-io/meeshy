package me.meeshy.sdk.media

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import me.meeshy.sdk.model.GallerySaveReport
import me.meeshy.sdk.model.GallerySaveRequest
import me.meeshy.sdk.model.GallerySaveTarget
import me.meeshy.sdk.model.GallerySaveTargetResolver
import me.meeshy.sdk.model.MediaFingerprint
import me.meeshy.sdk.model.MediaSaveLedger
import me.meeshy.sdk.model.MediaSaveOutcome
import me.meeshy.sdk.model.MediaStoreWrite

/**
 * Écrit un média distant dans la galerie (album « Meeshy ») — UNE fois (#14642).
 *
 * Exécutant muet de la règle pure [GallerySaveTargetResolver] (nom, MIME, album) et du registre
 * [MediaSaveLedger] : les octets sont d'abord rapatriés dans un fichier temporaire, leur empreinte
 * SHA-256 est cherchée dans le registre, et MediaStore n'est écrit que si la galerie ne les a pas
 * déjà. Un média déjà présent est un succès ([MediaSaveOutcome.ALREADY_PRESENT]). L'écriture
 * cloisonnée (Android 10+) n'exige aucune permission ; en deçà, [isSupported] est faux et rien
 * n'est tenté.
 */
public class GalleryMediaSaver(
    context: Context,
    private val ledger: MediaSaveLedger = MediaSaveLedgers.shared(context),
    private val io: CoroutineDispatcher = Dispatchers.IO,
) {
    private val appContext = context.applicationContext

    public suspend fun saveRemote(url: String, mimeHint: String? = null): MediaSaveOutcome =
        saveRemoteReport(url, mimeHint).outcome

    /**
     * Comme [saveRemote], et dit où le média déjà présent se trouve (la feuille « déjà dans votre téléphone »). Avec
     * [GallerySaveRequest.COPY], le doublon est écrit sur demande explicite, sous le nom que MediaStore donne.
     */
    public suspend fun saveRemoteReport(
        url: String,
        mimeHint: String? = null,
        request: GallerySaveRequest = GallerySaveRequest.IF_ABSENT,
    ): GallerySaveReport = saveOnce(GallerySaveTargetResolver.resolve(url = url, mimeHint = mimeHint), request) { fetch(url, mimeHint, it) }

    /** Comme [saveRemoteReport], pour un fichier que l'hôte tient déjà ([name] : son nom d'origine). [file] reste à son hôte, intact. */
    public suspend fun saveFileReport(
        file: File,
        name: String,
        mimeHint: String? = null,
        request: GallerySaveRequest = GallerySaveRequest.IF_ABSENT,
    ): GallerySaveReport = saveOnce(GallerySaveTargetResolver.resolve(url = name, mimeHint = mimeHint), request) { file.copyTo(it, overwrite = true) }

    private suspend fun saveOnce(
        target: GallerySaveTarget,
        request: GallerySaveRequest,
        fill: (staging: File) -> Unit,
    ): GallerySaveReport = withContext(io) {
        if (!isSupported) return@withContext GallerySaveReport(MediaSaveOutcome.FAILED)
        val staging = File(File(appContext.cacheDir, STAGING_DIR).apply { mkdirs() }, UUID.randomUUID().toString())
        try {
            fill(staging)
            val fingerprint = staging.inputStream().use(MediaFingerprint::of)
            val named = GallerySaveTargetResolver.byContent(target, fingerprint)
            val copy = request == GallerySaveRequest.COPY
            val outcome = ledger.saveOnce(fingerprint, named.entryName, request) { insert(staging, named, copy) }
            val existing = if (outcome == MediaSaveOutcome.ALREADY_PRESENT) ledger.existingUri(fingerprint) else null
            GallerySaveReport(outcome, existing)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            GallerySaveReport(MediaSaveOutcome.FAILED)
        } finally {
            staging.delete()
        }
    }

    private fun fetch(url: String, mimeHint: String?, into: File) {
        val cached = try {
            LocalMediaCaches.source?.copyInto(url, mimeHint, into) == true
        } catch (_: Exception) {
            false
        }
        if (!cached) download(url, into)
    }

    /**
     * Écrit [file] sous le nom dérivé de son contenu. Si MediaStore a dû le renommer, un fichier de ce nom — donc ce
     * média — occupait déjà l'album, peut-être d'une installation précédente : la copie est retirée (#14651).
     */
    private fun insert(file: File, target: GallerySaveTarget, copy: Boolean): MediaStoreWrite {
        val collection = if (target.mimeType.startsWith("video/")) {
            MediaStore.Video.Media.EXTERNAL_CONTENT_URI
        } else {
            MediaStore.Images.Media.EXTERNAL_CONTENT_URI
        }
        val resolver = appContext.contentResolver
        val pending = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, target.displayName)
            put(MediaStore.MediaColumns.MIME_TYPE, target.mimeType)
            put(MediaStore.MediaColumns.RELATIVE_PATH, target.relativePath)
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val item = resolver.insert(collection, pending) ?: return MediaStoreWrite.Failed
        if (!copy && nameOf(item, target) == MediaStoreWrite.NameTaken) {
            resolver.delete(item, null, null)
            return MediaStoreWrite.NameTaken
        }
        return try {
            resolver.openOutputStream(item)?.use { output -> file.inputStream().use { it.copyTo(output) } }
                ?: error("MediaStore output stream unavailable")
            resolver.update(item, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
            if (copy) return MediaStoreWrite.Written(item.toString())
            val written = nameOf(item, target)
            if (written == MediaStoreWrite.NameTaken) resolver.delete(item, null, null)
            written
        } catch (failure: Exception) {
            resolver.delete(item, null, null)
            throw failure
        }
    }

    /** Le nom que MediaStore a VRAIMENT donné à [item] — lisible sans permission : l'entrée est à l'app. */
    private fun nameOf(item: Uri, target: GallerySaveTarget): MediaStoreWrite {
        val projection = arrayOf(MediaStore.MediaColumns.DISPLAY_NAME)
        val actual = runCatching {
            val cursor = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val includePending = Bundle().apply { putInt(MediaStore.QUERY_ARG_MATCH_PENDING, MediaStore.MATCH_INCLUDE) }
                appContext.contentResolver.query(item, projection, includePending, null)
            } else {
                @Suppress("DEPRECATION")
                appContext.contentResolver.query(MediaStore.setIncludePending(item), projection, null, null, null)
            }
            cursor?.use { if (it.moveToFirst()) it.getString(0) else null }
        }.getOrNull()
        return MediaStoreWrite.classify(uri = item.toString(), requested = target.displayName, actual = actual)
    }

    private fun download(url: String, into: File) {
        val connection = URL(url).openConnection() as HttpURLConnection
        connection.connectTimeout = TIMEOUT_MS
        connection.readTimeout = TIMEOUT_MS
        connection.instanceFollowRedirects = true
        try {
            connection.inputStream.use { input -> into.outputStream().use { input.copyTo(it) } }
        } finally {
            connection.disconnect()
        }
    }

    public companion object {
        public val isSupported: Boolean get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q

        private const val STAGING_DIR = "gallery-save"
        private const val TIMEOUT_MS = 15_000
    }
}
