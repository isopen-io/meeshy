package me.meeshy.app.chat.export

import com.google.common.truth.Truth.assertThat
import java.io.ByteArrayOutputStream
import org.junit.Test

/** #26088 — le fichier écrit se relit image par image, et rend les couleurs qu'on lui a données. */
class CardGifEncoderTest {

    private val width = 97
    private val height = 53

    private fun solid(color: Int) = IntArray(width * height) { color }

    /** Assez de motifs pour remplir la table et la remettre à zéro plusieurs fois. */
    private val noise = IntArray(width * height).also { pixels ->
        var seed = 7L
        for (at in pixels.indices) {
            seed = seed * 48_271 % 2_147_483_647
            pixels[at] = 0xff000000.toInt() or (seed % 0xffffff).toInt()
        }
    }

    private fun encoded(vararg frames: IntArray): ByteArray = ByteArrayOutputStream().use { out ->
        CardGifEncoder(out, width, height).apply { frames.forEach { frame(it, delayMillis = 100) } }.finish()
        out.toByteArray()
    }

    @Test
    fun `every frame reads back with all its pixels`() {
        val gif = ReadGif(encoded(solid(0xff000000.toInt()), noise, solid(-1)))

        assertThat(gif.width to gif.height).isEqualTo(width to height)
        assertThat(gif.frames).hasSize(3)
        assertThat(gif.frames.map { it.size }.distinct()).containsExactly(width * height)
        assertThat(gif.delays).containsExactly(10, 10, 10)
        assertThat(gif.loops).isTrue()
    }

    @Test
    fun `black stays black and white stays white`() {
        val gif = ReadGif(encoded(solid(0xff000000.toInt()), solid(-1)))
        assertThat(gif.frames[0].toSet()).containsExactly(0x000000)
        assertThat(gif.frames[1].toSet()).containsExactly(0xffffff)
    }

    @Test
    fun `a color stays within one step of the palette`() {
        val gif = ReadGif(encoded(noise))
        gif.frames.single().forEachIndexed { at, shown ->
            for (shift in listOf(16, 8, 0)) {
                assertThat(kotlin.math.abs((shown shr shift and 0xff) - (noise[at] shr shift and 0xff))).isAtMost(52)
            }
        }
    }

    /** Un lecteur de GIF89a réduit à ce que l'encodeur écrit. */
    private class ReadGif(private val bytes: ByteArray) {
        private var at = 13 + 256 * 3
        val width = word(6)
        val height = word(8)
        val frames = mutableListOf<List<Int>>()
        val delays = mutableListOf<Int>()
        var loops = false

        init {
            assertThat(String(bytes, 0, 6, Charsets.US_ASCII)).isEqualTo("GIF89a")
            while (byte(at) != 0x3b) {
                if (byte(at) == 0x21) readExtension() else readFrame()
            }
        }

        private fun byte(index: Int) = bytes[index].toInt() and 0xff
        private fun word(index: Int) = byte(index) or (byte(index + 1) shl 8)

        private fun blocks(): ByteArray = ByteArrayOutputStream().also { out ->
            while (byte(at) != 0) {
                out.write(bytes, at + 1, byte(at))
                at += byte(at) + 1
            }
            at += 1
        }.toByteArray()

        private fun readExtension() {
            val kind = byte(at + 1)
            if (kind == 0xf9) delays += word(at + 4)
            if (kind == 0xff) loops = true
            at += 2
            blocks()
        }

        private fun readFrame() {
            assertThat(byte(at)).isEqualTo(0x2c)
            at += 11
            frames += decode(blocks()).map { index -> byte(13 + index * 3) shl 16 or (byte(14 + index * 3) shl 8) or byte(15 + index * 3) }
        }

        private fun decode(data: ByteArray): List<Int> {
            val out = mutableListOf<Int>()
            val table = ArrayList<List<Int>>()
            fun reset() { table.clear(); repeat(258) { table += listOf(it) } }
            reset()
            var size = 9
            var position = 0
            var previous: List<Int>? = null
            while (true) {
                var code = 0
                for (bit in 0 until size) code = code or ((data[(position + bit) shr 3].toInt() shr ((position + bit) and 7) and 1) shl bit)
                position += size
                if (code == 257) return out
                if (code == 256) { reset(); size = 9; previous = null; continue }
                val before = previous
                val entry = if (code < table.size) table[code] else checkNotNull(before).let { it + it.first() }
                if (before != null && table.size < 4096) table += before + entry.first()
                out += entry
                previous = entry
                if (table.size == 1 shl size && size < 12) size += 1
            }
        }
    }
}
