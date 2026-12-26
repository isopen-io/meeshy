package me.meeshy.app.kernel

import kotlinx.coroutines.CancellationException
import me.meeshy.core.kernel.keep.KernelKeepRefusal

/** Ce que la lecture d'un contenu du Kernel rend. */
internal sealed interface KernelKeptBytes {
    class Read(val plain: ByteArray) : KernelKeptBytes

    /** La copie est intacte : c'est ce téléphone qui ne peut pas la tenir. Relire échouerait encore. */
    data object TooHeavy : KernelKeptBytes

    data object Failed : KernelKeptBytes

    companion object {
        fun of(plain: ByteArray?): KernelKeptBytes = plain?.let(::Read) ?: Failed

        /**
         * Une pièce gardée, lue EN MÉMOIRE sous la même borne que l'écriture ([KernelKeepHeap]) : un tas qui ne la tient pas la
         * refuse avant le premier octet, un tas qui s'épuise en route rend un échec, jamais l'arrêt de l'app. [source] remet les
         * morceaux dans l'ordre ; ce qui en était lu avant un échec s'efface.
         */
        suspend fun read(
            size: Long,
            refusal: (Long?) -> KernelKeepRefusal? = KernelKeepHeap.refusal(),
            source: suspend (sink: suspend (ByteArray) -> Unit) -> Unit,
        ): KernelKeptBytes {
            if (size <= 0) return Failed
            if (refusal(size) != null) return TooHeavy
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
                return Read(into)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                return Failed
            } catch (_: OutOfMemoryError) {
                return Failed
            } finally {
                if (!isWhole) plain?.fill(0)
            }
        }
    }
}
