package me.meeshy.app.kernel

import com.google.common.truth.Truth.assertThat
import java.nio.channels.FileChannel
import java.nio.file.StandardOpenOption
import kotlinx.coroutines.runBlocking
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.keep.KernelKeepIncoming
import me.meeshy.core.kernel.keep.KernelKeepRefusal
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Un média de la pellicule se lit par plages, sans copie, et son accès se referme (#24617, #24620). */
class KernelKeepDeviceReaderTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val film = ByteArray(200_000) { (it % 251).toByte() }

    private fun open(): FileChannel {
        val path = folder.root.toPath().resolve("film")
        java.nio.file.Files.write(path, film)
        return FileChannel.open(path, StandardOpenOption.READ)
    }

    private val KernelKeepFetch.source: KernelPlainSource get() = (this as KernelKeepFetch.Read).source

    @Test
    fun `a media whose size is known is read by ranges and stays open until it is let go`() {
        val channel = open()
        val source = KernelDeviceRanges.of(channel, film.size.toLong()).source

        assertThat(source.read(150_000, 40_000)).isEqualTo(film.copyOfRange(150_000, 190_000))
        assertThat(source.read(0, 10)).isEqualTo(film.copyOfRange(0, 10))
        assertThat(channel.isOpen).isTrue()

        (source as AutoCloseable).close()
        assertThat(channel.isOpen).isFalse()
    }

    @Test
    fun `heavier than what memory holds is accepted, only the Kernel bound refuses`() {
        val large = KernelDeviceRanges.of(open(), KernelKeepIncoming.MAX_IN_MEMORY + 1)
        assertThat(large).isInstanceOf(KernelKeepFetch.Read::class.java)
        (large.source as AutoCloseable).close()

        val channel = open()
        assertThat(KernelDeviceRanges.of(channel, KernelCrypto.MAX_PLAIN_SIZE + 1)).isEqualTo(KernelKeepFetch.Refused(KernelKeepRefusal.TOO_LARGE))
        assertThat(channel.isOpen).isFalse()
    }

    @Test
    fun `a size the device does not tell is read in memory, and the access closed`() {
        val channel = open()
        val source = KernelDeviceRanges.of(channel, -1).source

        assertThat(source.read(0, source.size.toInt())).isEqualTo(film)
        assertThat(channel.isOpen).isFalse()
    }

    @Test
    fun `a media that breaks while its batch is prepared refuses the batch and closes every access`() = runBlocking {
        val whole = open()
        val cut = open()
        val batch = mapOf(
            "content://media/1" to KernelDeviceRanges.of(whole, film.size.toLong()),
            "content://media/2" to KernelDeviceRanges.of(cut, film.size + 1L),
        )

        val outcome = KernelKeepPreparation.prepare(
            requests = batch.keys.map { keepRequest(it, mimeType = "image/jpeg") },
            fetch = { batch.getValue(it.url) },
            build = { source, request, taken ->
                source.read(source.size - 4, 4)
                KernelKeepIncoming.of(source, request, "stamp", { "Photo" }, taken = taken)
            },
        )

        assertThat(outcome).isEqualTo(KernelKeepPreparation.Outcome.Refused(KernelKeepRefusal.UNREADABLE))
        assertThat(whole.isOpen).isFalse()
        assertThat(cut.isOpen).isFalse()
    }
}
