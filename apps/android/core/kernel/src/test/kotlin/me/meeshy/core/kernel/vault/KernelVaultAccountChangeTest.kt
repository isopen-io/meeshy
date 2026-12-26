package me.meeshy.core.kernel.vault

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.IOException
import java.time.Instant
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.deposit.KernelDepositPins
import me.meeshy.core.kernel.service.KernelServiceError
import me.meeshy.sdk.model.security.InMemorySecureStore
import org.junit.Test

/** #25158 : ce que la passerelle rend après un changement de compte ne se montre pas au suivant, et ne s'écrit pour personne. */
class KernelVaultAccountChangeTest {
    private val now = 1_800_000_000_000L
    private val pins = KernelDepositPins(InMemorySecureStore())
    private var account = "moi"
    private val gateway = FakeGateway().apply {
        hasVault = true
        records["VAULT"] = "rec:1234"
    }

    private fun TestScope.vault() = KernelVault(
        gateway, FakeOpaque(), scope = this as CoroutineScope, clock = { now },
        crypto = UnconfinedTestDispatcher(testScheduler), depositPins = pins.of("moi") { account == "moi" },
    )

    @Test
    fun `la pause servie au premier compte ne se montre pas au second`() = runTest {
        val until = now + 3_600_000
        val moments: List<Triple<String, suspend () -> Unit, suspend () -> Unit>> = listOf(
            Triple("pendant l'essai", { account = "elle" }, { throw IOException("hors ligne") }),
            Triple("pendant la relecture", {}, { account = "elle" }),
            Triple("pendant une relecture qui échoue", {}, { account = "elle"; throw IOException("hors ligne") }),
        )
        for ((moment, trying, reading) in moments) {
            account = "moi"
            gateway.onStatus = {}
            gateway.lockedUntil = null
            val vault = vault().also { it.refresh() }
            val before = vault.state.value.phase
            assertThat(before).isInstanceOf(KernelPhase.Locked::class.java)
            gateway.onUnlockFinish = {
                gateway.lockedUntil = Instant.ofEpochMilli(until).toString()
                gateway.onStatus = reading
                trying()
                throw KernelServiceError.Locked(Instant.ofEpochMilli(until).toString(), failures = 3)
            }

            vault.unlock("1234")

            assertWithMessage(moment).that(vault.state.value.phase).isEqualTo(before)
        }
    }

    @Test
    fun `un etat rendu sous un autre compte laisse l'ecran offrir Reessayer`() = runTest {
        gateway.onStatus = { account = "elle" }
        val vault = vault().also { it.refresh() }

        assertThat(vault.state.value.phase).isInstanceOf(KernelPhase.Failed::class.java)
        assertThat(vault.state.value.status).isNull()
    }

    @Test
    fun `un Kernel indisponible pour le premier compte ne se dit pas du second`() = runTest {
        gateway.onStatus = { throw KernelServiceError.Unavailable }
        val here = vault().also { it.refresh() }
        assertThat(here.state.value.phase).isEqualTo(KernelPhase.Unavailable)

        gateway.onStatus = {
            account = "elle"
            throw KernelServiceError.Unavailable
        }
        val left = vault().also { it.refresh() }

        assertThat(left.state.value.phase).isInstanceOf(KernelPhase.Failed::class.java)
    }
}
