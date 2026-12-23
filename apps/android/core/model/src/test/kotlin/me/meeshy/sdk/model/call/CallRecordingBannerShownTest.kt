package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** R1.5 (#17795) · #24255 — ma vignette ne fait place qu'à la capsule « Enregistrement en cours » ; le reste est dans la plaque. */
class CallRecordingBannerShownTest {

    @Test
    fun `au repos, ou pour un avis seul, aucun bandeau d'enregistrement`() {
        assertThat(CallRecordingState().isBannerShown).isFalse()
        assertThat(CallRecordingState(notice = CallRecordingNotice.Saved).isBannerShown).isFalse()
    }

    @Test
    fun `la question et l'attente vivent dans la plaque, pas dans la pile`() {
        val phases = listOf(
            CallRecordingPhase.Asking("c1"),
            CallRecordingPhase.Pending("c1", "r1", "u2", mine = false, mustAnswer = true),
            CallRecordingPhase.Pending("c1", "r1", "u2", mine = true, mustAnswer = false),
        )

        phases.forEach { assertThat(CallRecordingState(phase = it).isBannerShown).isFalse() }
    }

    @Test
    fun `l'enregistrement en cours montre sa capsule`() {
        val recording = CallRecordingPhase.Recording("c1", "r1", "u2", mine = false)

        assertThat(CallRecordingState(phase = recording).isBannerShown).isTrue()
    }
}
