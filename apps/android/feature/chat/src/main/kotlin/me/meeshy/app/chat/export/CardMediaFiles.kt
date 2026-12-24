package me.meeshy.app.chat.export

import android.content.Context
import android.media.MediaMetadataRetriever
import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import java.io.File
import java.io.IOException
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.isActive
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import me.meeshy.sdk.model.mediacache.MediaCacheCategory
import me.meeshy.ui.component.media.MeeshyMediaCache

/**
 * Les médias d'une carte en FICHIERS, ce qu'un décodeur demande. Chacun se lit une fois, par le cache des lecteurs — déjà
 * écouté ou regardé, il ne se télécharge pas —, et [clear] efface les copies avec l'atelier. Ce qu'un processus mort a laissé
 * part au lancement suivant ([sweepOrphans]) : le clair d'une pièce chiffrée ne reste pas sur le disque (#26305).
 */
class CardMediaFiles internal constructor(context: Context) {
    private val context = context.applicationContext

    /** Tout ce que l'atelier écrit de provisoire ; [clear] l'efface. */
    internal val directory = File(root(this.context.cacheDir), UUID.randomUUID().toString())
    private val gate = Mutex()
    private val held = HashMap<String, File>()

    /** `null` : le fichier ne se lit pas. */
    internal suspend fun file(url: String, isVideo: Boolean): File? = gate.withLock {
        held[url]?.takeIf { it.isFile } ?: fetch(url, isVideo)?.also { held[url] = it }
    }

    /** La durée que le FICHIER dit, en secondes. */
    internal suspend fun seconds(file: File): Double? = withContext(Dispatchers.IO) {
        val retriever = MediaMetadataRetriever()
        try {
            runCatching {
                retriever.setDataSource(file.path)
                retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()
            }.getOrNull()?.takeIf { it > 0 }?.let { it / 1000.0 }
        } finally {
            runCatching { retriever.release() }
        }
    }

    internal fun clear() {
        directory.deleteRecursively()
    }

    private suspend fun fetch(url: String, isVideo: Boolean): File? {
        val source = Uri.parse(url)
        if (source.scheme == "file") return source.path?.let(::File)?.takeIf { it.isFile }
        val target = File(directory, "${held.size}.${if (isVideo) "mp4" else "m4a"}")
        val copied = try {
            runInterruptible(Dispatchers.IO) {
                directory.mkdirs()
                if (source.scheme == "content") copyLocal(source, target) else copyServed(url, isVideo, target)
                target.length() > 0
            }
        } catch (_: IOException) {
            false
        } catch (_: SecurityException) {
            false
        }
        val leaving = currentCoroutineContext()
        // L'atelier s'est fermé pendant la copie : `clear` est peut-être déjà passé.
        if (!leaving.isActive) clear()
        leaving.ensureActive()
        return target.takeIf { copied }
    }

    private fun copyLocal(source: Uri, target: File) {
        val input = context.contentResolver.openInputStream(source) ?: throw IOException("stream")
        input.use { from -> target.outputStream().use { from.copyTo(it) } }
    }

    @OptIn(UnstableApi::class)
    private fun copyServed(url: String, isVideo: Boolean, target: File) {
        val category = if (isVideo) MediaCacheCategory.VIDEO else MediaCacheCategory.AUDIO
        MeeshyMediaCache.get(context).exporter(category).export(url, target)
    }

    companion object {
        internal fun root(cacheDir: File): File = File(cacheDir, "imager")

        /** Aucune copie ne survit à son processus : tout ce qui précède [processStartedAt] est un orphelin. */
        fun sweepOrphans(cacheDir: File, processStartedAt: Long): Int =
            root(cacheDir).listFiles().orEmpty().filter { it.lastModified() < processStartedAt }.count { it.deleteRecursively() }
    }
}
