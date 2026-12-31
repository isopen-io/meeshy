package me.meeshy.core.kernel.screen

import com.google.common.truth.Truth.assertThat
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelServiceError
import me.meeshy.core.kernel.vault.KernelLockInfo
import me.meeshy.core.kernel.vault.KernelProblem
import me.meeshy.core.kernel.vault.KernelUnlockOutcome
import org.junit.Test

class KernelGateLawsTest {

    private fun info(failures: Int, left: Int = 3, destroy: Boolean = false, pauseMs: Long = 3_600_000, lastChance: Boolean = false) =
        KernelLockInfo(failures, left, destroy, pauseMs, lastChance)

    @Test
    fun `sans échec, le pavé n'annonce aucun essai restant`() {
        assertThat(KernelUnlockLaw.remaining(info(failures = 0))).isNull()
    }

    @Test
    fun `après un échec, il dit combien d'essais avant la pause, ou avant la destruction`() {
        assertThat(KernelUnlockLaw.remaining(info(failures = 2, left = 3, pauseMs = 7_200_000)))
            .isEqualTo(KernelRemaining.BeforePause(attempts = 3, pauseMs = 7_200_000))
        assertThat(KernelUnlockLaw.remaining(info(failures = 8, left = 2, destroy = true)))
            .isEqualTo(KernelRemaining.BeforeDestroy(attempts = 2))
    }

    @Test
    fun `l'échec rendu par l'essai fait foi tant que l'hôte n'a pas relu d'état`() {
        val host = info(failures = 1)
        val fresh = info(failures = 2)
        assertThat(KernelUnlockLaw.lockLine(host, lastFailure = fresh)).isEqualTo(fresh)
        assertThat(KernelUnlockLaw.lockLine(host, lastFailure = null)).isEqualTo(host)
    }

    @Test
    fun `une création non confirmée ne se dit jamais la tienne`() {
        assertThat(KernelUnlockLaw.createdNotice(createdWhileLeaving = true, unconfirmed = true)).isEqualTo(KernelCreatedNotice.UNCONFIRMED)
        assertThat(KernelUnlockLaw.createdNotice(createdWhileLeaving = true, unconfirmed = false)).isEqualTo(KernelCreatedNotice.LOCKED)
        assertThat(KernelUnlockLaw.createdNotice(createdWhileLeaving = false, unconfirmed = false)).isNull()
    }

    @Test
    fun `un code faux dit seulement qu'il est faux, une pause ou une destruction ne laissent pas d'alerte`() {
        assertThat(KernelUnlockLaw.warning(KernelUnlockOutcome.Wrong(info(1)))).isEqualTo(KernelUnlockWarning.Wrong)
        assertThat(KernelUnlockLaw.warning(KernelUnlockOutcome.Failed(KernelProblem.GENERIC)))
            .isEqualTo(KernelUnlockWarning.Problem(KernelProblem.GENERIC))
        assertThat(KernelUnlockLaw.warning(KernelUnlockOutcome.Paused(10))).isNull()
        assertThat(KernelUnlockLaw.warning(KernelUnlockOutcome.Destroyed)).isNull()
        assertThat(KernelUnlockLaw.warning(KernelUnlockOutcome.Opened)).isNull()
        assertThat(KernelUnlockLaw.failure(KernelUnlockOutcome.Wrong(info(4)))).isEqualTo(info(4))
        assertThat(KernelUnlockLaw.failure(KernelUnlockOutcome.Opened)).isNull()
    }

    /** #26664 — l'iPhone arrondit pareil : l'attente annoncée n'est jamais trop courte. */
    @Test
    fun `une ouverture déjà en cours dit son attente, arrondie vers le haut`() {
        assertThat(KernelUnlockLaw.warning(KernelUnlockOutcome.Waiting(untilEpochMs = 9, interrupted = true)))
            .isEqualTo(KernelUnlockWarning.Wait(untilEpochMs = 9, interrupted = true))

        assertThat(KernelUnlockLaw.wait(1)).isEqualTo(KernelWait(1, inHours = false))
        assertThat(KernelUnlockLaw.wait(60_000)).isEqualTo(KernelWait(1, inHours = false))
        assertThat(KernelUnlockLaw.wait(60_001)).isEqualTo(KernelWait(2, inHours = false))
        assertThat(KernelUnlockLaw.wait(3_600_000)).isEqualTo(KernelWait(60, inHours = false))
        assertThat(KernelUnlockLaw.wait(3_600_001)).isEqualTo(KernelWait(2, inHours = true))
    }

    @Test
    fun `seul le Kernel parcouru précharge ses Récents, jamais un dossier`() {
        assertThat(KernelUnlockLaw.warmsRecents(category = null)).isTrue()
        assertThat(KernelUnlockLaw.warmsRecents(category = KernelCategory.IMAGE)).isFalse()
    }

    @Test
    fun `le dernier avertissement précède l'essai qui détruirait, une seule fois`() {
        val lastChance = info(failures = 9, left = 1, destroy = true, lastChance = true)
        assertThat(KernelUnlockLaw.showsFinalWarning(lastChance, confirmed = false)).isTrue()
        assertThat(KernelUnlockLaw.showsFinalWarning(lastChance, confirmed = true)).isFalse()
        assertThat(KernelUnlockLaw.showsFinalWarning(info(failures = 2), confirmed = false)).isFalse()
    }

    @Test
    fun `la pause se compte jusqu'à son terme, jamais en dessous de zéro`() {
        assertThat(KernelUnlockLaw.pauseLeftMs(untilEpochMs = 10_000, now = 4_000)).isEqualTo(6_000)
        assertThat(KernelUnlockLaw.pauseLeftMs(untilEpochMs = 10_000, now = 12_000)).isEqualTo(0)
        assertThat(KernelDuration.label(KernelUnlockLaw.pauseLeftMs(untilEpochMs = 3_725_000, now = 0))).isEqualTo("1:02:05")
    }

    @Test
    fun `l'entrée ne paraît que si le client est embarqué ET que la passerelle sert le Kernel`() {
        assertThat(KernelEntryAvailability.verdict(error = null)).isEqualTo(KernelServed.SERVED)
        assertThat(KernelEntryAvailability.verdict(error = KernelServiceError.Unavailable)).isEqualTo(KernelServed.NOT_SERVED)
        assertThat(KernelEntryAvailability.verdict(error = KernelServiceError.NoVault)).isEqualTo(KernelServed.SERVED)
        assertThat(KernelEntryAvailability.verdict(error = IllegalStateException("réseau"))).isEqualTo(KernelServed.UNKNOWN)
        assertThat(KernelEntryAvailability.verdict(error = KernelServiceError.Server(502))).isEqualTo(KernelServed.UNKNOWN)
        assertThat(KernelEntryAvailability.verdict(error = KernelServiceError.Server(429))).isEqualTo(KernelServed.SERVED)

        assertThat(KernelEntryAvailability.isShown(KernelServed.SERVED, hasClient = true)).isTrue()
        assertThat(KernelEntryAvailability.isShown(KernelServed.SERVED, hasClient = false)).isFalse()
        assertThat(KernelEntryAvailability.isShown(KernelServed.UNKNOWN, hasClient = true)).isFalse()
        assertThat(KernelEntryAvailability.isShown(KernelServed.NOT_SERVED, hasClient = true)).isFalse()
    }

    @Test
    fun `la destruction exige le mot tapé ET le mot de passe, et ne part qu'une fois`() {
        assertThat(KernelConfirmLaw.mayDestroy(word = "DESTROY", expected = "DESTROY", password = "secret", submitting = false)).isTrue()
        assertThat(KernelConfirmLaw.mayDestroy(word = "", expected = "DESTROY", password = "secret", submitting = false)).isFalse()
        assertThat(KernelConfirmLaw.mayDestroy(word = "DESTRO", expected = "DESTROY", password = "secret", submitting = false)).isFalse()
        assertThat(KernelConfirmLaw.mayDestroy(word = "DESTROY", expected = "DESTROY", password = "", submitting = false)).isFalse()
        assertThat(KernelConfirmLaw.mayDestroy(word = "DESTROY", expected = "DESTROY", password = "secret", submitting = true)).isFalse()
    }

    @Test
    fun `un mot attendu vide ne vaut jamais confirmation`() {
        assertThat(KernelConfirmLaw.mayDestroy(word = "", expected = "", password = "secret", submitting = false)).isFalse()
    }
}
