package me.meeshy.core.kernel.vault

import com.google.common.truth.Truth.assertThat
import java.io.IOException
import java.time.Instant
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.service.KernelServiceError
import org.junit.Test

/**
 * N4 (#24443) : à l'échéance de la pause imposée, le pavé revient. La relecture de l'état n'en est pas la condition —
 * hors ligne, elle échoue, et l'écran restait figé sur un compte à rebours à zéro.
 */
class KernelVaultPauseTest {

    private class Clock(var now: Long = 1_800_000_000_000L)

    private fun TestScope.pausedVault(gateway: FakeGateway, clock: Clock, pauseMs: Long): KernelVault {
        val vault = KernelVault(gateway, FakeOpaque(), scope = this as CoroutineScope, clock = { clock.now },
            crypto = UnconfinedTestDispatcher(testScheduler))
        gateway.hasVault = true
        gateway.records["VAULT"] = "rec:1234"
        gateway.failures = 3
        gateway.lockedUntil = Instant.ofEpochMilli(clock.now + pauseMs).toString()
        return vault
    }

    @Test
    fun `la pause passée rend le pavé même quand la relecture de l'état échoue`() = runTest {
        val gateway = FakeGateway()
        val clock = Clock()
        val vault = pausedVault(gateway, clock, pauseMs = 60_000)
        vault.refresh()
        assertThat(vault.state.value.phase).isInstanceOf(KernelPhase.PausedUntil::class.java)

        clock.now += 61_000
        gateway.onStatus = { throw IOException("hors ligne") }
        vault.pauseElapsed()

        val phase = vault.state.value.phase
        assertThat(phase).isInstanceOf(KernelPhase.Locked::class.java)
        assertThat((phase as KernelPhase.Locked).info.failures).isEqualTo(3)
    }

    @Test
    fun `une échéance annoncée trop tôt laisse la pause en place`() = runTest {
        val gateway = FakeGateway()
        val clock = Clock()
        val vault = pausedVault(gateway, clock, pauseMs = 60_000)
        vault.refresh()

        clock.now += 30_000
        gateway.onStatus = { throw IOException("hors ligne") }
        vault.pauseElapsed()

        assertThat(vault.state.value.phase).isInstanceOf(KernelPhase.PausedUntil::class.java)
    }

    @Test
    fun `en ligne, la passerelle a le dernier mot, et une pause prolongée reste une pause`() = runTest {
        val gateway = FakeGateway()
        val clock = Clock()
        val vault = pausedVault(gateway, clock, pauseMs = 60_000)
        vault.refresh()

        clock.now += 61_000
        gateway.lockedUntil = Instant.ofEpochMilli(clock.now + 3_600_000).toString()
        vault.pauseElapsed()

        val phase = vault.state.value.phase
        assertThat(phase).isInstanceOf(KernelPhase.PausedUntil::class.java)
        assertThat((phase as KernelPhase.PausedUntil).untilEpochMs).isEqualTo(clock.now + 3_600_000)
        assertThat(vault.state.value.statusReads).isEqualTo(2)
    }

    /** #24587 : le refus porte son échéance ; hors ligne juste après, l'écran de pause paraît quand même. */
    @Test
    fun `la pause que porte un refus se montre même quand la relecture de l'état échoue`() = runTest {
        val gateway = FakeGateway()
        val clock = Clock()
        val vault = pausedVault(gateway, clock, pauseMs = 0)
        gateway.lockedUntil = null
        vault.refresh()
        assertThat(vault.state.value.phase).isInstanceOf(KernelPhase.Locked::class.java)

        val until = clock.now + 3_600_000
        gateway.onUnlockFinish = {
            gateway.onStatus = { throw IOException("hors ligne") }
            throw KernelServiceError.Locked(Instant.ofEpochMilli(until).toString(), failures = 3)
        }

        assertThat(vault.unlock("1234")).isEqualTo(KernelUnlockOutcome.Paused(until))
        assertThat(vault.state.value.phase).isEqualTo(KernelPhase.PausedUntil(until, failures = 3))
    }
}
