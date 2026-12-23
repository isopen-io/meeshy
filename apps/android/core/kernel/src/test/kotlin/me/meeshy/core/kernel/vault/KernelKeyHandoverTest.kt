package me.meeshy.core.kernel.vault

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.KernelCrypto
import org.junit.Test

/** Une clé ouverte se remet à celui qui l'attend, ou s'efface (#26070). */
class KernelKeyHandoverTest {

    @Test
    fun `une cle ouverte pendant que l'appelant s'annule s'efface`() = runTest {
        val key = KernelCrypto.randomKey()
        val crypto = StandardTestDispatcher(testScheduler)
        lateinit var opening: Deferred<ByteArray>
        opening = async { handOver<ByteArray>(crypto, { it.fill(0) }) { key.also { opening.cancel() } } }
        testScheduler.advanceUntilIdle()

        assertThat(opening.isCancelled).isTrue()
        assertThat(key).isEqualTo(ByteArray(32))
    }

    @Test
    fun `une cle remise reste entiere`() = runTest {
        val key = KernelCrypto.randomKey()
        val copy = key.copyOf()

        assertThat(handOver<ByteArray>(StandardTestDispatcher(testScheduler), { it.fill(0) }) { key }).isEqualTo(copy)
    }
}
