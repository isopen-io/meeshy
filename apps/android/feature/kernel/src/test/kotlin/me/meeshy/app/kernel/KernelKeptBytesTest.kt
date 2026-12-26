package me.meeshy.app.kernel

import com.google.common.truth.Truth.assertThat
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertThrows
import org.junit.Test

/** Une pièce gardée se lit en mémoire : un tas trop petit la refuse, il n'arrête jamais l'app. */
class KernelKeptBytesTest {

    private val roomy = KernelKeepHeap.refusal(budget = 1_000)

    @Test
    fun `a piece is read whole, part after part`() = runBlocking {
        val read = KernelKeptBytes.read(size = 5, roomy) { sink ->
            sink(byteArrayOf(1, 2, 3))
            sink(byteArrayOf(4, 5))
        }

        assertThat((read as KernelKeptBytes.Read).plain).isEqualTo(byteArrayOf(1, 2, 3, 4, 5))
    }

    @Test
    fun `a message of many pieces survives a heap that runs out`() = runBlocking {
        val read = List(40) { KernelKeptBytes.read(size = 5, roomy) { throw OutOfMemoryError("tas épuisé") } }

        assertThat(read.toSet()).isEqualTo(setOf(KernelKeptBytes.Failed))
    }

    @Test
    fun `a piece beyond what this phone can hold is told apart from a failed one, before its first byte`() = runBlocking {
        var asked = 0

        val read = KernelKeptBytes.read(size = 1_001, roomy) { asked += 1 }

        assertThat(read).isEqualTo(KernelKeptBytes.TooHeavy)
        assertThat(asked).isEqualTo(0)
    }

    @Test
    fun `a failed read gives nothing, a cancelled one stays cancelled`() {
        assertThat(runBlocking { KernelKeptBytes.read(size = 5, roomy) { throw IOException("coupure") } }).isEqualTo(KernelKeptBytes.Failed)
        assertThrows(CancellationException::class.java) {
            runBlocking { KernelKeptBytes.read(size = 5, roomy) { throw CancellationException("fermé") } }
        }
    }
}
