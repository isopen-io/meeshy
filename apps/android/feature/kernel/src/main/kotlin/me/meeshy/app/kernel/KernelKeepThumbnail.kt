package me.meeshy.app.kernel

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.media.MediaDataSource
import android.media.MediaMetadataRetriever
import android.os.Build
import java.io.ByteArrayOutputStream
import java.io.IOException
import javax.inject.Inject
import kotlin.math.roundToInt
import me.meeshy.core.kernel.KernelPlainSource

/** La petite image que le manifeste CHIFFRÉ d'un média gardé porte, et que sa tuile montre ; `null` : l'icône du dossier. */
fun interface KernelKeepThumbnails {
    fun make(source: KernelPlainSource, mimeType: String): ByteArray?
}

/**
 * Tirée des octets que la garde tient déjà (#24621, miroir de `KernelThumbnail` d'iOS) : la photo, debout, ou la première
 * image d'une vidéo, au plus [SIDE] pixels de côté et jamais agrandie. Rien ne passe par le disque, et les pixels décodés
 * s'effacent dès que le JPEG est fait. Un média qui ne se décode pas se garde sans vignette.
 */
internal class DeviceKernelKeepThumbnails internal constructor(private val firstFrame: (KernelPlainSource) -> Bitmap?) : KernelKeepThumbnails {
    @Inject
    constructor() : this(::firstFrameOf)

    override fun make(source: KernelPlainSource, mimeType: String): ByteArray? = try {
        when (mimeType.substringBefore('/').lowercase()) {
            "image" -> decoded(source)?.let { jpeg(it, orientationOf(source)) }
            "video" -> firstFrame(source)?.let { jpeg(it, ExifInterface.ORIENTATION_NORMAL) }
            else -> null
        }
    } catch (_: IOException) {
        null
    } catch (_: RuntimeException) {
        null
    } catch (_: OutOfMemoryError) {
        null
    }

    private fun decoded(source: KernelPlainSource): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeStream(KernelPlainStream(source), null, bounds)
        val edge = maxOf(bounds.outWidth, bounds.outHeight)
        if (edge <= 0) return null
        val options = BitmapFactory.Options().apply {
            inMutable = true
            inSampleSize = generateSequence(1) { it * 2 }.takeWhile { it == 1 || edge / it >= SIDE }.last()
        }
        return BitmapFactory.decodeStream(KernelPlainStream(source), null, options)
    }

    private fun jpeg(bitmap: Bitmap, orientation: Int): ByteArray? {
        var small: Bitmap? = null
        try {
            small = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, placed(bitmap, orientation), true)
            val out = ByteArrayOutputStream()
            return if (small.compress(Bitmap.CompressFormat.JPEG, QUALITY, out)) out.toByteArray() else null
        } finally {
            small?.eraseIfMutable()
            bitmap.eraseIfMutable()
        }
    }

    /** `BitmapFactory` ignore l'orientation : sans elle, une prise de l'objectif arriverait couchée. */
    private fun placed(bitmap: Bitmap, orientation: Int): Matrix = Matrix().apply {
        val scale = (SIDE.toFloat() / maxOf(bitmap.width, bitmap.height)).coerceAtMost(1f)
        postScale(scale, scale)
        when (orientation) {
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> postScale(-1f, 1f)
            ExifInterface.ORIENTATION_ROTATE_180 -> postRotate(180f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> postScale(1f, -1f)
            ExifInterface.ORIENTATION_TRANSPOSE -> { postRotate(90f); postScale(-1f, 1f) }
            ExifInterface.ORIENTATION_ROTATE_90 -> postRotate(90f)
            ExifInterface.ORIENTATION_TRANSVERSE -> { postRotate(270f); postScale(-1f, 1f) }
            ExifInterface.ORIENTATION_ROTATE_270 -> postRotate(270f)
        }
    }

    private fun orientationOf(source: KernelPlainSource): Int = try {
        ExifInterface(KernelPlainStream(source)).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
    } catch (_: IOException) {
        ExifInterface.ORIENTATION_NORMAL
    }

    internal companion object {
        const val SIDE = 256
        private const val QUALITY = 70

        private fun firstFrameOf(source: KernelPlainSource): Bitmap? {
            val retriever = MediaMetadataRetriever()
            try {
                retriever.setDataSource(PlainMedia(source))
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O_MR1) return retriever.getFrameAtTime(0L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                val (width, height) = retriever.boundedFrame() ?: return null
                return retriever.getScaledFrameAtTime(0L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, width, height)
            } finally {
                runCatching { retriever.release() }
            }
        }

        /** Les dimensions de l'image, ramenées à [SIDE] : sans elles, une petite vidéo serait agrandie. */
        private fun MediaMetadataRetriever.boundedFrame(): Pair<Int, Int>? {
            fun side(key: Int) = extractMetadata(key)?.toIntOrNull()?.takeIf { it > 0 }
            val width = side(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH) ?: return null
            val height = side(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT) ?: return null
            val scale = (SIDE.toFloat() / maxOf(width, height)).coerceAtMost(1f)
            return (width * scale).roundToInt().coerceAtLeast(1) to (height * scale).roundToInt().coerceAtLeast(1)
        }
    }

    /** Le clair d'une vidéo, lu par positions en mémoire : le décodeur n'en reçoit ni fichier ni adresse. */
    private class PlainMedia(private val source: KernelPlainSource) : MediaDataSource() {
        override fun getSize(): Long = source.size

        override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
            if (size == 0) return 0
            val count = minOf(size.toLong(), source.size - position).toInt()
            if (position < 0 || count <= 0) return -1
            source.read(position, count).copyInto(buffer, offset)
            return count
        }

        override fun close() = Unit
    }
}
