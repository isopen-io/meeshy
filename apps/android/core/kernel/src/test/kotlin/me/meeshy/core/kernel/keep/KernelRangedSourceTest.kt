package me.meeshy.core.kernel.keep

import com.google.common.truth.Truth.assertThat
import java.io.IOException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.FakeGateway
import me.meeshy.core.kernel.vault.FakeOpaque
import me.meeshy.core.kernel.vault.KernelIncoming
import me.meeshy.core.kernel.vault.KernelVault
import org.junit.Assert.assertThrows
import org.junit.Test

/** Un média de l'appareil se garde par plages, son accès ouvert une fois et refermé une fois (#24617). */
class KernelRangedSourceTest {

    private class Device(val size: Int, private val present: Int = size) {
        var closed = 0
        var widest = 0
        fun byte(at: Long) = (at % 251).toByte()

        /** Rend au plus 1 000 octets d'un coup, comme un accès lent. */
        val source = KernelRangedSource(size.toLong(), { position, into, at ->
            widest = maxOf(widest, into.size)
            val count = minOf(1_000, into.size - at, (present - position).toInt())
            for (index in 0 until count) into[at + index] = byte(position + index)
            count
        }, { closed++ })
        val whole get() = ByteArray(size) { byte(it.toLong()) }
    }

    @Test
    fun `every range is where it was, however slowly it comes`() {
        val device = Device(10_000)

        assertThat(device.source.read(0, 10_000)).isEqualTo(device.whole)
        assertThat(device.source.read(2_345, 3_000)).isEqualTo(device.whole.copyOfRange(2_345, 5_345))
        assertThat(device.source.read(10_000, 0)).isEmpty()
    }

    @Test
    fun `a media cut since, or closed, fails instead of giving wrong bytes`() {
        val cut = Device(10_000, present = 4_000)
        assertThrows(IOException::class.java) { cut.source.read(3_500, 1_000) }

        val closed = Device(10).also { it.source.close(); it.source.close() }
        assertThrows(IOException::class.java) { closed.source.read(0, 1) }
        assertThat(closed.closed).isEqualTo(1)
    }

    @Test
    fun `a media released during its keep is kept whole, then closed once`() = runTest {
        val device = Device(3 * KernelCrypto.SEGMENT_SIZE + 7)
        val gateway = FakeGateway()
        val vault = KernelVault(gateway, FakeOpaque(), scope = this as CoroutineScope).also { it.create("1234") }
        val item = KernelIncoming(device.source, "film.mp4", "video/mp4", KernelCategory.VIDEO)
        var closedMeanwhile = -1
        gateway.onCreateItem = {
            KernelKeepRun.discard(listOf(item))
            closedMeanwhile = device.closed
        }

        assertThat(vault.library.add(item)).isTrue()

        assertThat(closedMeanwhile).isEqualTo(0)
        assertThat(device.closed).isEqualTo(1)
        assertThat(device.widest).isAtMost(KernelCrypto.SEGMENT_SIZE)
        vault.library.loadEntries(KernelCategory.VIDEO)
        val kept = vault.library.state.value.entries.getValue(KernelCategory.VIDEO).single()
        assertThat(vault.library.content(kept)).isEqualTo(device.whole)
    }

    @Test
    fun `a media that will not be kept closes its access`() {
        val device = Device(10)
        val item = KernelIncoming(device.source, "a.jpg", "image/jpeg", KernelCategory.IMAGE)

        KernelKeepRun.discard(listOf(item))
        KernelKeepRun.discard(listOf(item))

        assertThat(device.closed).isEqualTo(1)
    }

    @Test
    fun `only an address the device shares is on the device`() {
        assertThat(KernelKeepAddress.isOnDevice("content://media/external/images/media/12")).isTrue()
        listOf("https://a/b.jpg", "file:///data/data/x", "content://", "content:", "").forEach {
            assertThat(KernelKeepAddress.isOnDevice(it)).isFalse()
        }
    }
}
