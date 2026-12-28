package me.meeshy.core.kernel.vault

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.time.Instant
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.deposit.KernelVolatileDepositPins
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelServiceError
import org.junit.Test

/** Le serveur se tait (#26665) ou garde la place d'un autre essai (#26664) : l'écran dit lequel, jamais que le code est faux. */
@OptIn(ExperimentalCoroutinesApi::class)
class KernelServerSilentTest {

    private val gateway = FakeGateway()

    /** Un Kernel refermé, son pavé à l'écran. */
    private suspend fun TestScope.locked(): KernelVault {
        val vault = KernelVault(
            gateway, FakeOpaque(), scope = this as CoroutineScope, clock = { NOW },
            crypto = UnconfinedTestDispatcher(testScheduler), depositPins = KernelVolatileDepositPins(), openVaults = KernelOpenVaults(),
        )
        vault.create(CODE)
        vault.setOwnCode(OWN, KernelCategory.VIDEO)
        vault.lock()
        vault.refresh()
        assertThat(vault.state.value.phase).isInstanceOf(KernelPhase.Locked::class.java)
        return vault
    }

    /** Les [times] premières fins restent sans réponse ; les suivantes passent. */
    private fun silentFinish(retryAfterMs: Long?, times: Int = Int.MAX_VALUE) {
        var left = times
        gateway.onUnlockFinish = { if (left-- > 0) throw KernelServiceError.ServerSilent(retryAfterMs) }
    }

    // #26665

    @Test
    fun `une panne qui dure dit que le serveur ne repond pas, et le pave reste la`() = runTest {
        val vault = locked()
        silentFinish(retryAfterMs = 2_000)

        assertThat(vault.unlock(CODE)).isEqualTo(KernelUnlockOutcome.Failed(KernelProblem.NOT_RESPONDING))

        assertThat(gateway.tries).isEqualTo(1)
        assertThat(gateway.aborted).isEmpty()
        assertThat(vault.state.value.phase).isInstanceOf(KernelPhase.Locked::class.java)
        assertThat(vault.state.value.door.door).isEqualTo(KernelVaultDoor.Closed)
    }

    @Test
    fun `un essai parti avec la panne se refait en entier, une seule fois`() = runTest {
        val vault = locked()
        silentFinish(retryAfterMs = null, times = 1)
        assertThat(vault.unlock(CODE)).isEqualTo(KernelUnlockOutcome.Opened)
        assertThat(gateway.tries).isEqualTo(2)
        assertThat(vault.isOpen).isTrue()

        silentFinish(retryAfterMs = null)
        assertThat(vault.unlock(OWN, KernelCategory.VIDEO)).isEqualTo(KernelUnlockOutcome.Failed(KernelProblem.NOT_RESPONDING))
        assertThat(gateway.tries).isEqualTo(4)
        assertThat(vault.isOpen).isTrue()
        vault.leave().join()
    }

    /** L'échec a pu être compté avant la panne : le déclarer deux fois rapprocherait l'effacement. */
    @Test
    fun `un code faux reste sans reponse ne se declare pas deux fois`() = runTest {
        val vault = locked()
        gateway.onUnlockAbort = { KernelServiceError.ServerSilent(null) }

        assertThat(vault.unlock(WRONG)).isEqualTo(KernelUnlockOutcome.Failed(KernelProblem.NOT_RESPONDING))

        assertThat(gateway.tries).isEqualTo(1)
        assertThat(gateway.aborted).hasSize(1)
    }

    @Test
    fun `le Kernel quitte pendant la panne n'ouvre aucun autre essai`() = runTest {
        val vault = locked()
        gateway.onUnlockFinish = {
            vault.leave()
            throw KernelServiceError.ServerSilent(null)
        }

        assertThat(vault.unlock(CODE)).isEqualTo(KernelUnlockOutcome.Failed(KernelProblem.LOCKED))

        assertThat(gateway.tries).isEqualTo(1)
        assertThat(vault.isOpen).isFalse()
    }

    // #26664

    @Test
    fun `une ouverture deja en cours dit jusqu'a quand attendre`() = runTest {
        val vault = locked()
        gateway.onUnlockStart = { throw KernelServiceError.AttemptInProgress(interrupted = false, until = iso(LATER)) }

        assertThat(vault.unlock(CODE)).isEqualTo(KernelUnlockOutcome.Waiting(LATER, interrupted = false))

        assertThat(gateway.tries).isEqualTo(0)
        assertThat(vault.state.value.phase).isInstanceOf(KernelPhase.Locked::class.java)
    }

    @Test
    fun `sans heure a venir lisible, le texte d'avant reste`() = runTest {
        val vault = locked()
        for (until in listOf(null, "bientôt", iso(NOW), iso(NOW - 60_000))) {
            gateway.onUnlockStart = { throw KernelServiceError.AttemptInProgress(interrupted = false, until = until) }

            assertWithMessage("$until").that(vault.unlock(CODE)).isEqualTo(KernelUnlockOutcome.Failed(KernelProblem.OPENING_IN_PROGRESS))
        }
    }

    /** Le Kernel ouvert ne se met pas en pause : le pavé du dossier est seul à dire l'attente. */
    @Test
    fun `des ouvertures interrompues se disent au pave d'un dossier, le Kernel reste ouvert`() = runTest {
        val vault = locked()
        assertThat(vault.unlock(CODE)).isEqualTo(KernelUnlockOutcome.Opened)
        gateway.onUnlockStart = { throw KernelServiceError.AttemptInProgress(interrupted = true, until = iso(LATER)) }

        assertThat(vault.unlock(OWN, KernelCategory.VIDEO)).isEqualTo(KernelUnlockOutcome.Waiting(LATER, interrupted = true))

        assertThat(vault.state.value.phase).isEqualTo(KernelPhase.Open)
        vault.leave().join()
    }

    private fun iso(at: Long): String = Instant.ofEpochMilli(at).toString()

    private companion object {
        const val NOW = 1_800_000_000_000L
        const val LATER = NOW + 90_000
        const val CODE = "246813"
        const val WRONG = "111111"
        const val OWN = "975318"
    }
}
