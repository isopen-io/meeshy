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
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import me.meeshy.sdk.model.mediacache.MediaCacheCategory
import me.meeshy.ui.component.media.MeeshyMediaCache

/**
 * Les médias d'une carte en FICHIERS, ce qu'un décodeur demande. Chacun se lit une fois, par le cache des lecteurs — déjà
 * écouté ou regardé, il ne se télécharge pas —, et [clear] efface les copies avec l'atelier.
 */
internal class CardMediaFiles(context: Context) {
    private val context = context.applicationContext

    /** Tout ce que l'atelier écrit de provisoire ; [clear] l'efface. */
    val directory = File(this.context.cacheDir, "imager/${UUID.randomUUID()}")
    private val gate = Mutex()
    private val held = HashMap<String, File>()

    /** `null` : le fichier ne se lit pas. */
    suspend fun file(url: String, isVideo: Boolean): File? = gate.withLock {
        held[url]?.takeIf { it.isFile } ?: fetch(url, isVideo)?.also { held[url] = it }
    }

    /** La durée que le FICHIER dit, en secondes. */
    suspend fun seconds(file: File): Double? = withContext(Dispatchers.IO) {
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

    fun clear() {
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
        currentCoroutineContext().ensureActive()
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
}
