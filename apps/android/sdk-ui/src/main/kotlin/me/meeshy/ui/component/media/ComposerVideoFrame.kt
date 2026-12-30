package me.meeshy.ui.component.media

import android.content.Context
import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.util.LruCache
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext

/**
 * Une image À EXTRAIRE d'une vidéo (#13863) : l'instant [atMs] de la vidéo à [address]. Un chargeur d'images ne sait pas
 * décoder une vidéo — remise à Coil, son adresse ne peint rien (« Failed to create image decoder », recette S8 du
 * 2026-10-31) : la vignette des Médias restait vide, la vidéo posée était une carte grise. Partagée par les stories, les
 * commentaires et le plateau d'une conversation (#14705) : l'adresse choisie suffit, la copie n'est pas attendue.
 */
public data class ComposerVideoFrame(val address: String, val atMs: Long = 0)

/** L'image que peint un chargeur d'images pour [model] : telle quelle, ou extraite de la vidéo (`null` le temps de la décoder). */
@Composable
public fun rememberComposerPicture(model: Any?): Any? {
    val frame = model as? ComposerVideoFrame ?: return model
    val context = LocalContext.current
    val bitmap by produceState(VideoFrames.cached(frame), frame) {
        value = composerVideoFrameBitmap(context, frame)
    }
    return bitmap
}

/** L'image de [frame], hors du fil principal : celle déjà extraite, sinon décodée de la vidéo (`null` si elle ne se lit pas). */
public suspend fun composerVideoFrameBitmap(context: Context, frame: ComposerVideoFrame): Bitmap? =
    VideoFrames.cached(frame) ?: VideoFrames.turns.withPermit {
        VideoFrames.cached(frame) ?: withContext(Dispatchers.IO) { VideoFrames.extract(context, frame) }
    }

/** Les images extraites, gardées le temps de la composition : une vignette et la scène ne décodent pas deux fois la même. */
private object VideoFrames {
    private val cache = LruCache<ComposerVideoFrame, Bitmap>(CACHED_FRAMES)

    /** Un décodeur vidéo tient l'image entière : une sélection de vidéos n'en ouvre que deux à la fois. */
    val turns = Semaphore(MAX_DECODERS)

    fun cached(frame: ComposerVideoFrame): Bitmap? = cache.get(frame)

    fun extract(context: Context, frame: ComposerVideoFrame): Bitmap? {
        val retriever = MediaMetadataRetriever()
        return try {
            val uri = Uri.parse(frame.address)
            when (uri.scheme?.lowercase()) {
                "file" -> retriever.setDataSource(uri.path)
                "content", "android.resource" -> retriever.setDataSource(context, uri)
                else -> retriever.setDataSource(frame.address, emptyMap())
            }
            retriever.frameWithin(frame.atMs * MICROS_PER_MILLI, MAX_SIDE_PX)?.also { cache.put(frame, it) }
        } catch (_: Exception) {
            null
        } finally {
            runCatching { retriever.release() }
        }
    }

    private const val CACHED_FRAMES = 12
    private const val MAX_DECODERS = 2
    private const val MAX_SIDE_PX = 540
    private const val MICROS_PER_MILLI = 1_000L
}

/** L'image la plus proche de [atMicros], réduite À LA SOURCE quand le système le permet : une vidéo 4K ne monte pas entière en mémoire. */
internal fun MediaMetadataRetriever.frameWithin(atMicros: Long, maxSide: Int): Bitmap? {
    val reduced = if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O_MR1) {
        null
    } else {
        val side = minOf(maxSide, longestSide() ?: maxSide)
        getScaledFrameAtTime(atMicros, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, side, side)
    }
    return reduced ?: getFrameAtTime(atMicros, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)?.scaledWithin(maxSide)
}

private fun MediaMetadataRetriever.longestSide(): Int? =
    listOf(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH, MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)
        .mapNotNull { key -> extractMetadata(key)?.toIntOrNull()?.takeIf { it > 0 } }
        .maxOrNull()

private fun Bitmap.scaledWithin(maxSide: Int): Bitmap {
    val longest = maxOf(width, height)
    if (longest <= maxSide || longest == 0) return this
    val ratio = maxSide.toFloat() / longest
    return Bitmap.createScaledBitmap(this, (width * ratio).toInt().coerceAtLeast(1), (height * ratio).toInt().coerceAtLeast(1), true)
}
