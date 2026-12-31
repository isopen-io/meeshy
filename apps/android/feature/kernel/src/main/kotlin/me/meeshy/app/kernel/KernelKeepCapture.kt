package me.meeshy.app.kernel

import android.media.ExifInterface
import java.io.IOException
import java.io.InputStream
import me.meeshy.core.kernel.KernelNameLaw
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.keep.KernelKeepIncoming
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.core.kernel.keep.KernelMimeSniffer

/** Le clair d'un média, en flux, pour ce qui ne sait lire qu'un flux : rien n'en est recopié d'avance, ni écrit. */
internal class KernelPlainStream(private val source: KernelPlainSource) : InputStream() {
    private var position = 0L

    override fun available(): Int = (source.size - position).coerceAtMost(Int.MAX_VALUE.toLong()).toInt()

    override fun read(): Int {
        val one = ByteArray(1)
        return if (read(one, 0, 1) < 0) -1 else one[0].toInt() and 0xFF
    }

    override fun read(into: ByteArray, offset: Int, length: Int): Int {
        if (length == 0) return 0
        val count = minOf(length, available(), WINDOW)
        if (count <= 0) return -1
        source.read(position, count).copyInto(into, offset)
        position += count
        return count
    }

    override fun skip(count: Long): Long = count.coerceIn(0L, source.size - position).also { position += it }

    private companion object {
        const val WINDOW = 64 * 1024
    }
}

/** Le type d'un média lu, dit par sa tête seulement. */
internal fun KernelPlainSource.mimeType(request: KernelKeepRequest): String =
    KernelKeepIncoming.mimeType(read(0, minOf(size, KernelMimeSniffer.HEAD.toLong()).toInt()), request)

/** La prise de vue d'une photo, lue dans l'EXIF des octets que la garde tient déjà (#24594). */
internal object KernelKeepCapture {
    /** L'instant qui nomme [source], ou `null` : un média déjà nommé, qui n'est pas une photo, ou qui ne le dit pas. */
    fun stamp(source: KernelPlainSource, request: KernelKeepRequest): String? {
        val mimeType = source.mimeType(request)
        if (!mimeType.startsWith("image/", ignoreCase = true) || KernelNameLaw.chosen(request.name.orEmpty().trim(), mimeType) != null) return null
        return try {
            val exif = ExifInterface(KernelPlainStream(source))
            listOf(ExifInterface.TAG_DATETIME_ORIGINAL, ExifInterface.TAG_DATETIME_DIGITIZED)
                .firstNotNullOfOrNull { tag -> exif.getAttribute(tag)?.let(KernelKeepStamp::ofCapture) }
        } catch (_: IOException) {
            null
        } catch (_: RuntimeException) {
            null
        } catch (_: OutOfMemoryError) {
            null
        }
    }
}
