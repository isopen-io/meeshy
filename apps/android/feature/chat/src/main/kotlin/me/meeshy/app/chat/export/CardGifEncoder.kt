package me.meeshy.app.chat.export

import java.io.OutputStream

/**
 * **UN GIF AU FIL DE L'EAU** (miroir de `gif-encoder.ts`) : une palette fixe de 252 couleurs, un tramage ordonné 4×4, la
 * compression LZW du format et la boucle sans fin. Chaque image s'écrit dans [out] dès qu'elle est peinte ; aucune ne reste en
 * mémoire.
 */
internal class CardGifEncoder(private val out: OutputStream, private val width: Int, private val height: Int) {
    private val indices = ByteArray(width * height)

    init {
        out.write("GIF89a".toByteArray(Charsets.US_ASCII))
        word(width)
        word(height)
        bytes(0xf7, 0, 0)
        out.write(PALETTE)
        bytes(0x21, 0xff, 0x0b)
        out.write("NETSCAPE2.0".toByteArray(Charsets.US_ASCII))
        bytes(0x03, 0x01, 0, 0, 0)
    }

    /** [argb] : `width * height` pixels, ligne par ligne. */
    fun frame(argb: IntArray, delayMillis: Int) {
        quantize(argb)
        bytes(0x21, 0xf9, 0x04, 0)
        word(maxOf(2, (delayMillis + 5) / 10))
        bytes(0, 0, 0x2c)
        word(0)
        word(0)
        word(width)
        word(height)
        bytes(0, CODE_SIZE)
        BlockSink(out).use { blocks -> compress(blocks) }
    }

    fun finish() = out.write(0x3b)

    private fun quantize(argb: IntArray) {
        for (y in 0 until height) for (x in 0 until width) {
            val at = y * width + x
            val pixel = argb[at]
            val threshold = (BAYER[(y and 3) * 4 + (x and 3)] + 0.5f) / 16f
            val r = level(pixel ushr 16 and 0xff, REDS, threshold)
            val g = level(pixel ushr 8 and 0xff, GREENS, threshold)
            val b = level(pixel and 0xff, BLUES, threshold)
            indices[at] = (r * GREENS * BLUES + g * BLUES + b).toByte()
        }
    }

    private fun level(value: Int, levels: Int, threshold: Float): Int = minOf(levels - 1, (value / 255f * (levels - 1) + threshold).toInt())

    /** Des codes de 9 à 12 bits, la table remise à zéro quand elle est pleine. */
    private fun compress(sink: BlockSink) {
        val table = CodeTable()
        var size = CODE_SIZE + 1
        var next = END + 1
        sink.code(CLEAR, size)
        var prefix = indices[0].toInt() and 0xff
        for (at in 1 until indices.size) {
            val symbol = indices[at].toInt() and 0xff
            val key = prefix shl 8 or symbol
            val known = table[key]
            if (known >= 0) {
                prefix = known
                continue
            }
            sink.code(prefix, size)
            if (next < TABLE_LIMIT) {
                table[key] = next
                next += 1
                if (next > 1 shl size && size < MAX_BITS) size += 1
            } else {
                sink.code(CLEAR, size)
                table.clear()
                size = CODE_SIZE + 1
                next = END + 1
            }
            prefix = symbol
        }
        sink.code(prefix, size)
        sink.code(END, size)
    }

    private fun word(value: Int) = bytes(value and 0xff, value shr 8 and 0xff)
    private fun bytes(vararg values: Int) = values.forEach(out::write)

    /** Un dictionnaire à adressage ouvert : une image de 480 pixels de large fait des centaines de milliers de lectures. */
    private class CodeTable {
        private val keys = IntArray(SLOTS) { EMPTY }
        private val codes = IntArray(SLOTS)

        operator fun get(key: Int): Int = slot(key).let { if (keys[it] == key) codes[it] else -1 }
        operator fun set(key: Int, code: Int) = slot(key).let { keys[it] = key; codes[it] = code }
        fun clear() = keys.fill(EMPTY)

        private fun slot(key: Int): Int {
            var at = (key * HASH ushr SHIFT) and (SLOTS - 1)
            while (keys[at] != EMPTY && keys[at] != key) at = (at + 1) and (SLOTS - 1)
            return at
        }

        private companion object {
            const val SLOTS = 16_384
            const val SHIFT = 18
            const val HASH = -1_640_531_527
            const val EMPTY = -1
        }
    }

    /** Les octets d'une image, par blocs de 255 au plus. */
    private class BlockSink(private val out: OutputStream) : AutoCloseable {
        private val block = ByteArray(255)
        private var filled = 0
        private var buffer = 0
        private var bits = 0

        fun code(value: Int, size: Int) {
            buffer = buffer or (value shl bits)
            bits += size
            while (bits >= 8) push()
        }

        override fun close() {
            if (bits > 0) push()
            flush()
            out.write(0)
        }

        private fun push() {
            block[filled++] = buffer.toByte()
            buffer = buffer ushr 8
            bits -= 8
            if (filled == block.size) flush()
        }

        private fun flush() {
            if (filled == 0) return
            out.write(filled)
            out.write(block, 0, filled)
            filled = 0
        }
    }

    companion object {
        private const val REDS = 6
        private const val GREENS = 7
        private const val BLUES = 6
        private const val CODE_SIZE = 8
        private const val CLEAR = 256
        private const val END = 257
        private const val TABLE_LIMIT = 4096
        private const val MAX_BITS = 12
        private val BAYER = intArrayOf(0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5)

        internal val PALETTE: ByteArray = ByteArray(256 * 3).also { palette ->
            for (r in 0 until REDS) for (g in 0 until GREENS) for (b in 0 until BLUES) {
                val at = (r * GREENS * BLUES + g * BLUES + b) * 3
                palette[at] = scaled(r, REDS)
                palette[at + 1] = scaled(g, GREENS)
                palette[at + 2] = scaled(b, BLUES)
            }
        }

        private fun scaled(level: Int, levels: Int): Byte = (level * 255.0 / (levels - 1) + 0.5).toInt().toByte()
    }
}
