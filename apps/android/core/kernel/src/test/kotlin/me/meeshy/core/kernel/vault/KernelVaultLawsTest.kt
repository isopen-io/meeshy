package me.meeshy.core.kernel.vault

import com.google.common.truth.Truth.assertThat
import me.meeshy.core.kernel.service.KernelServiceError
import me.meeshy.core.kernel.service.KernelStatus
import org.junit.Test

class KernelVaultLawsTest {

    private val now = 1_800_000_000_000L

    @Test
    fun `un effacement refuse dit pourquoi (#26091)`() {
        assertThat(KernelPhases.problem(KernelServiceError.InvalidPassword)).isEqualTo(KernelProblem.PASSWORD)
        assertThat(KernelPhases.problem(KernelServiceError.PasswordNotSet)).isEqualTo(KernelProblem.PASSWORD_NOT_SET)
        assertThat(KernelPhases.problem(KernelServiceError.TooManyAttempts)).isEqualTo(KernelProblem.TOO_MANY_ATTEMPTS)
        assertThat(KernelPhases.problem(KernelServiceError.TooManyCodeChanges)).isEqualTo(KernelProblem.TOO_MANY_CODE_CHANGES)
    }

    @Test
    fun `la phase se lit de l'état servi`() {
        assertThat(KernelPhases.phase(KernelStatus(KernelStatus.State.NO_VAULT), isOpen = false, now = now)).isEqualTo(KernelPhase.Intro)
        assertThat(KernelPhases.phase(KernelStatus(KernelStatus.State.ACTIVE, ready = false), isOpen = true, now = now)).isEqualTo(KernelPhase.Intro)
        assertThat(KernelPhases.phase(KernelStatus(KernelStatus.State.ACTIVE, ready = true), isOpen = true, now = now)).isEqualTo(KernelPhase.Open)
        assertThat(KernelPhases.phase(KernelStatus(KernelStatus.State.ACTIVE, ready = true, consecutiveFailures = 2), isOpen = false, now = now))
            .isEqualTo(KernelPhase.Locked(KernelLockInfo(failures = 2, attemptsBeforeNextConsequence = 0, nextConsequenceIsDestroy = false, nextPauseMs = 0, nextFailureDestroys = false)))
        assertThat(KernelPhases.phase(KernelStatus(KernelStatus.State.DESTROYED, reason = "FAILURES"), isOpen = false, now = now))
            .isEqualTo(KernelPhase.Destroyed(atEpochMs = null, cause = KernelDestroyCause.FAILURES))
    }

    @Test
    fun `une pause en cours prime sur un coffre ouvert, une pause passée ne compte plus`() {
        val paused = KernelStatus(KernelStatus.State.ACTIVE, ready = true, lockedUntil = "2027-01-15T09:00:00Z", consecutiveFailures = 3)
        val phase = KernelPhases.phase(paused, isOpen = true, now = now)
        assertThat(phase).isEqualTo(KernelPhase.PausedUntil(java.time.Instant.parse("2027-01-15T09:00:00Z").toEpochMilli(), 3))

        val past = paused.copy(lockedUntil = "2020-01-01T00:00:00Z")
        assertThat(KernelPhases.phase(past, isOpen = true, now = now)).isEqualTo(KernelPhase.Open)
    }

    @Test
    fun `une pause d'interruption se dit à part, et ne ferme pas un coffre ouvert`() {
        val interrupted = KernelStatus(KernelStatus.State.ACTIVE, ready = true, unlockRetryAt = "2027-01-15T09:00:00Z", consecutiveFailures = 1)
        val until = java.time.Instant.parse("2027-01-15T09:00:00Z").toEpochMilli()
        assertThat(KernelPhases.phase(interrupted, isOpen = false, now = now)).isEqualTo(KernelPhase.PausedUntil(until, 1, interrupted = true))
        assertThat(KernelPhases.phase(interrupted, isOpen = true, now = now)).isEqualTo(KernelPhase.Open)
        assertThat(KernelPhases.phase(interrupted, isOpen = false, now = until)).isInstanceOf(KernelPhase.Locked::class.java)
    }

    @Test
    fun `une pause pour codes faux prime sur une pause d'interruption`() {
        val both = KernelStatus(KernelStatus.State.ACTIVE, ready = true, lockedUntil = "2027-01-15T09:00:00Z", unlockRetryAt = "2027-01-15T12:00:00Z", consecutiveFailures = 3)
        val until = java.time.Instant.parse("2027-01-15T09:00:00Z").toEpochMilli()
        assertThat(KernelPhases.phase(both, isOpen = false, now = now)).isEqualTo(KernelPhase.PausedUntil(until, 3))
    }

    @Test
    fun `une ouverture en cours ailleurs ne se dit pas interrompue`() {
        assertThat(KernelPhases.problem(KernelServiceError.AttemptInProgress(interrupted = true))).isEqualTo(KernelProblem.INTERRUPTED)
        assertThat(KernelPhases.problem(KernelServiceError.AttemptInProgress(interrupted = false))).isEqualTo(KernelProblem.OPENING_IN_PROGRESS)
    }

    @Test
    fun `seul un refus de la passerelle prouve qu'une création n'a pas eu lieu`() {
        assertThat(KernelPhases.mayHaveBeenApplied(java.io.IOException())).isTrue()
        assertThat(KernelPhases.mayHaveBeenApplied(KernelServiceError.Unavailable)).isTrue()
        assertThat(KernelPhases.mayHaveBeenApplied(KernelServiceError.Server(502))).isTrue()
        assertThat(KernelPhases.mayHaveBeenApplied(KernelServiceError.Server(409))).isFalse()
        assertThat(KernelPhases.mayHaveBeenApplied(KernelServiceError.AlreadyExists)).isFalse()
    }

    @Test
    fun `l'écho attendu s'absorbe une fois, dans sa fenêtre, pour sa raison`() {
        val echoes = KernelOwnEchoes()
        echoes.expect("created", "o1", at = now)

        assertThat(echoes.absorb("code-changed", "o1", now)).isFalse()
        assertThat(echoes.absorb("created", "o1", now + 1_000)).isTrue()
        assertThat(echoes.absorb("created", "o1", now + 2_000)).isFalse()
        assertThat(echoes.wasAbsorbed("o1")).isTrue()

        echoes.expect("created", "o2", at = now)
        assertThat(echoes.absorb("created", "o2", now + 31_000)).isFalse()
        assertThat(echoes.absorb("created", null, now)).isFalse()
    }

    @Test
    fun `la fenêtre de Récents s'étend d'une page sans dépasser le contenu`() {
        assertThat(KernelFeed.extended(0, total = 200)).isEqualTo(60)
        assertThat(KernelFeed.extended(180, total = 200)).isEqualTo(200)
        assertThat(KernelFeed.needsListing(listed = null, served = 3)).isTrue()
        assertThat(KernelFeed.needsListing(listed = 3, served = 3)).isFalse()
        assertThat(KernelFeed.needsListing(listed = 3, served = 4)).isTrue()
        assertThat(KernelFeed.needsListing(listed = 3, served = null)).isFalse()
    }

    @Test
    fun `la sélection s'ouvre par l'appui long, coche dans l'ordre et se referme vide`() {
        val selection = KernelSelection().begin("a").toggle("b").toggle("c").toggle("a")
        assertThat(selection.ids).containsExactly("b", "c").inOrder()
        assertThat(selection.isActive).isTrue()
        assertThat(KernelSelection().toggle("x").ids).isEmpty()
        assertThat(selection.end()).isEqualTo(KernelSelection())
    }

    @Test
    fun `au plafond de l'envoi, cocher ne change rien, et chaque coche dit son rang`() {
        val full = KernelSelection().begin("a", cap = 2).toggle("b")

        assertThat(full.toggle("c")).isEqualTo(full)
        assertThat(full.number("b")).isEqualTo(2)
        assertThat(full.number("c")).isNull()
        assertThat(full.toggle("a").toggle("c").ids).containsExactly("b", "c").inOrder()
        assertThat(full.end()).isEqualTo(KernelSelection())
    }

    @Test
    fun `la lecture garde le dernier dixième pour le déchiffrement`() {
        assertThat(KernelReading.fraction(received = 0, of = 4)).isEqualTo(0.0)
        assertThat(KernelReading.fraction(received = 4, of = 4)).isWithin(1e-9).of(0.9)
        assertThat(KernelReading.fraction(received = 9, of = 4)).isWithin(1e-9).of(0.9)
    }

    @Test
    fun `un effacement de raison inconnue ne se prete pas a la personne`() {
        assertThat(listOf("USER_REQUEST", "EMAIL_LINK").map(KernelDestroyCause::of).toSet()).containsExactly(KernelDestroyCause.REQUEST)
        assertThat(listOf(null, "ACCOUNT_CLOSED").map(KernelDestroyCause::of).toSet()).containsExactly(KernelDestroyCause.UNKNOWN)
    }
}
