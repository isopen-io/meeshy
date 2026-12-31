package me.meeshy.core.kernel.vault

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.IOException
import java.time.Instant
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.deposit.KernelDepositPinStore
import me.meeshy.core.kernel.deposit.KernelDepositPins
import me.meeshy.core.kernel.deposit.KernelVolatileDepositPins
import me.meeshy.core.kernel.opaque.KernelOpaqueClient
import me.meeshy.core.kernel.service.KernelAlertPosition
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelServiceError
import me.meeshy.sdk.model.security.InMemorySecureStore
import org.junit.Test

/**
 * #26547 : le dernier essai ne part qu'averti. L'état se relit avant l'envoi d'un code, du coffre comme d'un dossier, et la
 * réponse d'un essai suffit à dire une pause ou un effacement.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class KernelLastTryTest {

    private val gateway = FakeGateway()

    private fun TestScope.vault(
        pins: KernelDepositPinStore = KernelVolatileDepositPins(),
        opaque: KernelOpaqueClient = FakeOpaque(),
        lastPosition: () -> KernelAlertPosition? = { null },
    ) = KernelVault(
        gateway, opaque, scope = this as CoroutineScope, clock = { NOW },
        crypto = UnconfinedTestDispatcher(testScheduler), depositPins = pins, openVaults = KernelOpenVaults(), lastPosition = lastPosition,
    )

    /** Un Kernel refermé, son pavé à l'écran, l'état lu AVANT que des codes faux ne se comptent ailleurs. */
    private suspend fun TestScope.locked(pins: KernelDepositPinStore = KernelVolatileDepositPins(), opaque: KernelOpaqueClient = FakeOpaque()): KernelVault {
        founded()
        return vault(pins, opaque).also { it.refresh() }
    }

    private suspend fun TestScope.founded() {
        gateway.hasVault = false
        gateway.records.clear()
        val owner = vault()
        owner.create(CODE)
        owner.setOwnCode(OWN, KernelCategory.VIDEO)
        owner.leave().join()
        gateway.failures = 0
        gateway.revoked.clear()
        gateway.onStatus = {}
    }

    // Rien ne part sur un état qu'on ne vient pas de lire

    @Test
    fun `l'etat ne se lit pas, le code reste ici et l'ecran le dit`() = runTest {
        val vault = locked()
        gateway.failures = 9
        gateway.onStatus = { throw IOException("hors ligne") }

        assertThat(vault.unlock(WRONG)).isEqualTo(KernelUnlockOutcome.Failed(KernelProblem.GENERIC))

        assertThat(gateway.tries).isEqualTo(0)
        assertThat(gateway.hasVault).isTrue()
        assertThat(vault.state.value.isWorking).isFalse()
        assertThat(vault.state.value.door.door).isEqualTo(KernelVaultDoor.Closed)
    }

    @Test
    fun `l'etat se relit, le code attend, puis l'avertissement se demande`() = runTest {
        val vault = locked()
        gateway.failures = 9
        val reading = CompletableDeferred<Unit>()
        gateway.onStatus = { reading.await() }

        val attempt = async { vault.unlock(WRONG) }
        runCurrent()
        assertThat(attempt.isActive).isTrue()
        assertThat(gateway.tries).isEqualTo(0)

        reading.complete(Unit)
        assertThat(attempt.await()).isEqualTo(KernelUnlockOutcome.LastTry)
        assertThat(gateway.tries).isEqualTo(0)
    }

    @Test
    fun `neuf codes faux comptes ailleurs, le code attend l'accord puis part`() = runTest {
        val vault = locked()
        gateway.failures = 9

        assertThat(vault.unlock(WRONG)).isEqualTo(KernelUnlockOutcome.LastTry)
        assertThat(gateway.tries).isEqualTo(0)
        val phase = vault.state.value.phase
        assertThat((phase as KernelPhase.Locked).info.nextFailureDestroys).isTrue()

        assertThat(vault.unlock(WRONG, lastTryAccepted = true)).isEqualTo(KernelUnlockOutcome.Destroyed)
        assertThat(gateway.tries).isEqualTo(1)
        assertThat(gateway.hasVault).isFalse()
    }

    @Test
    fun `le code d'un dossier n'est jamais le dernier essai, faux il ne compte rien, juste il ne remet rien a zero`() = runTest {
        val vault = locked()
        assertThat(vault.unlock(CODE)).isEqualTo(KernelUnlockOutcome.Opened)
        gateway.failures = 9

        val wrong = vault.unlock(WRONG, KernelCategory.VIDEO)
        assertThat((wrong as KernelUnlockOutcome.Wrong).info.failures).isEqualTo(0)
        assertThat(wrong.info.nextFailureDestroys).isFalse()
        assertThat(gateway.failures).isEqualTo(9)
        assertThat(vault.isOpen).isTrue()

        assertThat(vault.unlock(OWN, KernelCategory.VIDEO)).isEqualTo(KernelUnlockOutcome.Opened)
        assertThat(gateway.failures).isEqualTo(9)
        assertThat(vault.lockInfo().failures).isEqualTo(9)
        vault.leave().join()
    }

    @Test
    fun `une pause du Kernel retient aussi le code d'un dossier`() = runTest {
        val vault = locked()
        assertThat(vault.unlock(CODE)).isEqualTo(KernelUnlockOutcome.Opened)
        val known = gateway.tries
        gateway.failures = 3
        gateway.lockedUntil = Instant.ofEpochMilli(LATER).toString()

        assertThat(vault.unlock(OWN, KernelCategory.VIDEO)).isEqualTo(KernelUnlockOutcome.Paused(LATER))

        assertThat(gateway.tries).isEqualTo(known)
        vault.leave().join()
    }

    /** Une passerelle d'avant #26902 compte encore ce code. */
    @Test
    fun `la ou il se compte encore, le code d'un dossier suit la meme regle, et laisse le Kernel ouvert`() = runTest {
        gateway.recovers = false
        val vault = locked()
        assertThat(vault.unlock(CODE)).isEqualTo(KernelUnlockOutcome.Opened)
        val known = gateway.tries
        gateway.failures = 9

        assertThat(vault.unlock(WRONG, KernelCategory.VIDEO)).isEqualTo(KernelUnlockOutcome.LastTry)
        assertThat(gateway.tries).isEqualTo(known)
        assertThat(vault.isOpen).isTrue()

        assertThat(vault.unlock(OWN, KernelCategory.VIDEO, lastTryAccepted = true)).isEqualTo(KernelUnlockOutcome.Opened)
        assertThat(vault.isReadable(KernelCategory.VIDEO)).isTrue()
        assertThat(vault.lockInfo().nextFailureDestroys).isFalse()
        vault.leave().join()
    }

    @Test
    fun `en pause ou efface ailleurs, l'ecran le dit sans perdre un essai`() = runTest {
        val vault = locked()
        gateway.failures = 3
        gateway.lockedUntil = Instant.ofEpochMilli(LATER).toString()
        assertThat(vault.unlock(WRONG)).isEqualTo(KernelUnlockOutcome.Paused(LATER))
        assertThat(vault.state.value.phase).isEqualTo(KernelPhase.PausedUntil(LATER, failures = 3))

        gateway.lockedUntil = null
        gateway.erasedByFailures()
        assertThat(vault.unlock(WRONG)).isEqualTo(KernelUnlockOutcome.Destroyed)
        assertThat((vault.state.value.phase as KernelPhase.Destroyed).cause).isEqualTo(KernelDestroyCause.FAILURES)

        assertThat(gateway.tries).isEqualTo(0)
        assertThat(gateway.failures).isEqualTo(3)
    }

    // Le Kernel quitté, ou le compte changé, pendant la relecture

    @Test
    fun `le compte change pendant la relecture, rien ne part et l'etat du second ne se montre pas`() = runTest {
        var account = "moi"
        val vault = locked(KernelDepositPins(InMemorySecureStore()).of("moi") { account == "moi" })
        val before = vault.state.value.phase
        gateway.failures = 9
        gateway.onStatus = { account = "elle" }

        assertThat(vault.unlock(CODE)).isEqualTo(KernelUnlockOutcome.Failed(KernelProblem.LOCKED))

        assertThat(gateway.tries).isEqualTo(0)
        assertThat(vault.state.value.phase).isEqualTo(before)
    }

    /** La feuille « Ajouter au Kernel » fermée, ou l'app quittée : rien n'était parti, aucun essai ne se compte. */
    @Test
    fun `le Kernel se quitte pendant la relecture, rien ne part et la session se revoque une fois`() = runTest {
        val exits: Map<String, (KernelVault) -> Unit> = mapOf(
            "la sortie" to { it.leave() },
            "l'arriere-plan" to { it.wentToBackground() },
            "un autre appareil" to { it.stateChanged(KernelStateEvent("locked", "ailleurs")) },
        )
        for ((what, exit) in exits) for (category in listOf(null, KernelCategory.VIDEO)) {
            val vault = locked()
            if (category != null) vault.unlock(CODE)
            val known = gateway.tries
            val reading = CompletableDeferred<Unit>()
            gateway.onStatus = { reading.await() }
            val attempt = async { vault.unlock(if (category == null) CODE else OWN, category) }
            runCurrent()

            exit(vault)
            reading.complete(Unit)

            assertWithMessage(what).that(attempt.await()).isEqualTo(KernelUnlockOutcome.Failed(KernelProblem.LOCKED))
            runCurrent()
            assertWithMessage(what).that(gateway.tries).isEqualTo(known)
            assertWithMessage(what).that(vault.isOpen).isFalse()
            assertWithMessage(what).that(gateway.revoked).hasSize(if (category == null) 0 else 1)
        }
    }

    // Une seule relecture par ouverture

    @Test
    fun `une ouverture lit l'etat une fois, avant le code, et le compte repart de zero`() = runTest {
        for (warms in listOf(false, true)) {
            val vault = locked()
            gateway.failures = 2
            val triedAtReading = mutableListOf<Int>()
            gateway.onStatus = { triedAtReading += gateway.tries }
            val before = gateway.tries

            assertThat(vault.unlock(CODE, warmsRecents = warms)).isEqualTo(KernelUnlockOutcome.Opened)

            assertThat(triedAtReading).containsExactly(before)
            assertThat(vault.isOpen).isTrue()
            assertThat(vault.lockInfo()).isEqualTo(KernelLockInfo(0, 3, nextConsequenceIsDestroy = false, nextPauseMs = 3_600_000, nextFailureDestroys = false))
            vault.leave().join()
        }
    }

    /** La relecture part pendant le calcul du code : elle n'attend pas qu'il finisse. */
    @Test
    fun `l'etat se relit pendant que le code se calcule`() = runTest {
        val computing = CompletableDeferred<Unit>()
        val slow = object : KernelOpaqueClient by FakeOpaque() {
            override suspend fun startLogin(code: String) = FakeOpaque().startLogin(code).also { computing.await() }
        }
        val vault = locked(opaque = slow)
        val reads = vault.state.value.statusReads

        val attempt = async { vault.unlock(CODE) }
        runCurrent()
        assertThat(attempt.isActive).isTrue()
        assertThat(vault.state.value.statusReads).isEqualTo(reads + 1)

        computing.complete(Unit)
        assertThat(attempt.await()).isEqualTo(KernelUnlockOutcome.Opened)
        vault.leave().join()
    }

    /** L'accord de joindre la position se lit dans l'état qui vient d'arriver, pas dans celui d'avant. */
    @Test
    fun `la position ne part plus si l'accord a ete retire ailleurs`() = runTest {
        founded()
        gateway.alertPosition = true
        val vault = vault(lastPosition = { KernelAlertPosition(48.85, 2.35) }).also { it.refresh() }
        gateway.alertPosition = false

        vault.unlock(WRONG)

        assertThat(gateway.positions.last()).isNull()
    }

    // La réponse de l'essai suffit

    @Test
    fun `la relecture suivante echoue, la pause ou l'effacement se dit quand meme`() = runTest {
        val until = Instant.ofEpochMilli(LATER).toString()
        val cases: List<Triple<KernelServiceError?, KernelUnlockOutcome, KernelPhase>> = listOf(
            Triple(KernelServiceError.Locked(until, failures = 3), KernelUnlockOutcome.Paused(LATER), KernelPhase.PausedUntil(LATER, 3)),
            Triple(null, KernelUnlockOutcome.Destroyed, KernelPhase.Destroyed(NOW, KernelDestroyCause.FAILURES)),
            // Effacé pendant l'essai, d'un autre appareil : la passerelle le dit sans dire pourquoi, l'écran non plus.
            Triple(KernelServiceError.Destroyed, KernelUnlockOutcome.Destroyed, KernelPhase.Destroyed(null, KernelDestroyCause.UNKNOWN)),
            Triple(
                KernelServiceError.AttemptInProgress(interrupted = true, until = until), KernelUnlockOutcome.Failed(KernelProblem.INTERRUPTED),
                KernelPhase.PausedUntil(LATER, 0, interrupted = true),
            ),
        )
        for ((answer, outcome, phase) in cases) {
            val vault = locked()
            gateway.failures = 9
            gateway.onUnlockAbort = {
                gateway.onStatus = { throw IOException("hors ligne") }
                answer
            }

            assertWithMessage("$answer").that(vault.unlock(WRONG, lastTryAccepted = true)).isEqualTo(outcome)
            assertWithMessage("$answer").that(vault.state.value.phase).isEqualTo(phase)
        }
    }

    private fun KernelVault.lockInfo(): KernelLockInfo = KernelPhases.lockInfo(state.value.status!!)

    private companion object {
        const val NOW = 1_800_000_000_000L
        const val LATER = NOW + 3_600_000
        const val CODE = "246813"
        const val WRONG = "111111"
        const val OWN = "975318"
    }
}
