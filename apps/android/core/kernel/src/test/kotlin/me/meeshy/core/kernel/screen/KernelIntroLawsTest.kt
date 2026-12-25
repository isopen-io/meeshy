package me.meeshy.core.kernel.screen

import com.google.common.truth.Truth.assertThat
import me.meeshy.core.kernel.KernelAttemptPolicy
import org.junit.Test

/** La présentation du Kernel (#23876), miroir de `KernelIntroTests` d'iOS. */
class KernelIntroLawsTest {

    @Test
    fun `quatre pages se suivent, sans boucle`() {
        assertThat(KernelIntroPage.entries.map { it.next }).containsExactly(KernelIntroPage.ADDING, KernelIntroPage.PRIVACY, KernelIntroPage.DEFENSE, null).inOrder()
        assertThat(KernelIntroPage.PURPOSE.previous).isNull()
        assertThat(KernelIntroPage.DEFENSE.previous).isEqualTo(KernelIntroPage.PRIVACY)
    }

    @Test
    fun `l'echelle des echecs est celle de la loi`() {
        val rungs = KernelAttemptLadder.rungs

        assertThat(rungs.map { it.first }).containsExactly(3, 5, 7, 10).inOrder()
        assertThat(rungs.map { it.last }).containsExactly(3, 5, 9, 10).inOrder()
        assertThat(rungs.map { it.lockForMs / 3_600_000L }).containsExactly(1L, 12L, 48L, 0L).inOrder()
        assertThat(rungs.map { it.destroys }).containsExactly(false, false, false, true).inOrder()
        assertThat(rungs.last().last).isEqualTo(KernelAttemptPolicy.DESTROY_AT)
    }

    @Test
    fun `le palier atteint est le dernier franchi`() {
        assertThat(KernelAttemptLadder.reached(2)).isNull()
        assertThat(KernelAttemptLadder.reached(4)?.first).isEqualTo(3)
        assertThat(KernelAttemptLadder.reached(9)?.first).isEqualTo(7)
        assertThat(KernelAttemptLadder.reached(10)?.destroys).isTrue()
    }

    @Test
    fun `l'adresse des alertes ne montre que sa premiere lettre et son domaine`() {
        assertThat(KernelAlertAddress.masked("alice@exemple.com")).isEqualTo("a•••@exemple.com")
        for (address in listOf(null, "", "alice", "@exemple.com")) assertThat(KernelAlertAddress.masked(address)).isNull()
    }

    @Test
    fun `une scene ne joue que regardee, et reste sur son dernier battement sans animations`() {
        assertThat(KernelSceneClock.plays(isCurrent = true, isActive = true, reduceMotion = false)).isTrue()
        assertThat(KernelSceneClock.plays(isCurrent = false, isActive = true, reduceMotion = false)).isFalse()
        assertThat(KernelSceneClock.plays(isCurrent = true, isActive = false, reduceMotion = false)).isFalse()
        assertThat(KernelSceneClock.plays(isCurrent = true, isActive = true, reduceMotion = true)).isFalse()
        assertThat(KernelSceneClock.firstBeat(5, reduceMotion = true)).isEqualTo(4)
        assertThat(KernelSceneClock.next(4, 5)).isEqualTo(0)
        assertThat(KernelSceneClock.holdMs(4, 5)).isGreaterThan(KernelSceneClock.holdMs(0, 5))
    }
}
