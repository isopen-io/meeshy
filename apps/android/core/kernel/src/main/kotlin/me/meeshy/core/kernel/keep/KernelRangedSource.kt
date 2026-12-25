package me.meeshy.core.kernel.keep

import java.io.IOException
import me.meeshy.core.kernel.KernelPlainSource

/** Lit au plus [into]`.size - at` octets à [position], posés à partir de [at] ; zéro ou moins : la fin du média. */
public fun interface KernelRangeRead {
    public fun read(position: Long, into: ByteArray, at: Int): Int
}

/**
 * Un média de l'appareil lu par PLAGES, là où il est (#24617) : la garde n'en tient jamais plus d'une plage en clair, quelle
 * que soit sa taille. Ouvert une fois et gardé ouvert jusqu'à [close], que l'élément relâché appelle. Un média raccourci
 * depuis, ou fermé, ne rend jamais des octets faux : la lecture échoue.
 */
public class KernelRangedSource(
    override val size: Long,
    private val ranges: KernelRangeRead,
    private val onClose: () -> Unit,
) : KernelPlainSource, AutoCloseable {
    private var closed = false

    @Synchronized
    override fun read(offset: Long, length: Int): ByteArray {
        require(offset >= 0 && length >= 0 && offset + length <= size) { "lecture hors du média" }
        if (closed) throw IOException("média fermé")
        val out = ByteArray(length)
        var filled = 0
        while (filled < length) {
            val count = ranges.read(offset + filled, out, filled)
            if (count <= 0) throw IOException("média raccourci")
            filled += count
        }
        return out
    }

    @Synchronized
    override fun close() {
        if (closed) return
        closed = true
        onClose()
    }
}
