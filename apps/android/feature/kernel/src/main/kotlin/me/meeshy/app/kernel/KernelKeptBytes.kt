package me.meeshy.app.kernel

import kotlinx.coroutines.CancellationException
import me.meeshy.core.kernel.keep.KernelKeepRefusal

/**
 * Une pièce gardée, lue EN MÉMOIRE sous la même borne que l'écriture ([KernelKeepHeap]) : un tas qui ne la tient pas la refuse
 * avant le premier octet, un tas qui s'épuise en route rend un échec, jamais l'arrêt de l'app. Ce qui en était lu s'efface.
 */
internal object KernelKeptBytes {
    /** `null` : la pièce ne se lit pas. [source] remet les morceaux dans l'ordre. */
    suspend fun read(
        size: Long,
        refusal: (Long?) -> KernelKeepRefusal? = KernelKeepHeap.refusal(),
        source: suspend (sink: suspend (ByteArray) -> Unit) -> Unit,
    ): ByteArray? {
        if (size <= 0 || refusal(size) != null) return null
        var plain: ByteArray? = null
        var isWhole = false
        try {
            val into = ByteArray(size.toInt()).also { plain = it }
            var read = 0
            source { part ->
                part.copyInto(into, read)
                read += part.size
            }
            isWhole = true
            return into
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            return null
        } catch (_: OutOfMemoryError) {
            return null
        } finally {
            if (!isWhole) plain?.fill(0)
        }
    }
}
