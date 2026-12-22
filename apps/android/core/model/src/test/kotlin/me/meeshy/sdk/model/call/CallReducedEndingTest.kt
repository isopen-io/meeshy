package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #24395 — la loi de tenue de la vignette d'appel réduit qui finit (miroir de `CallReducedEnding`, iOS #24389). */
class CallReducedEndingTest {
    @Test
    fun `la vignette qu'on voyait garde sa place quand l'appel se termine`() {
        assertThat(CallReducedEnding.keepsFarewell(wasShowing = true, isShowing = false, isEnded = true)).isTrue()
    }

    @Test
    fun `rien ne se voyait ou l'appel continue ou la vignette se voit encore, aucun adieu`() {
        assertThat(CallReducedEnding.keepsFarewell(wasShowing = false, isShowing = false, isEnded = true)).isFalse()
        assertThat(CallReducedEnding.keepsFarewell(wasShowing = true, isShowing = false, isEnded = false)).isFalse()
        assertThat(CallReducedEnding.keepsFarewell(wasShowing = true, isShowing = true, isEnded = true)).isFalse()
    }

    @Test
    fun `une fin qui propose ne se dit pas dans la vignette, l'ecran de fin se reprend`() {
        assertThat(CallReducedEnding.keepsFarewell(wasShowing = true, isShowing = false, isEnded = true, proposes = true)).isFalse()
        assertThat(CallReducedEnding.keepsFarewell(wasShowing = true, isShowing = false, isEnded = true, proposes = false)).isTrue()
    }

    @Test
    fun `la fin propose quand Reessayer ou Laisser un message s'offre, sinon non`() {
        val offer = CallVoicemailOffer(conversationId = "c1", callId = "k1")
        assertThat(CallReducedEnding.endProposes(canRetry = true, voicemailOffer = null)).isTrue()
        assertThat(CallReducedEnding.endProposes(canRetry = false, voicemailOffer = offer)).isTrue()
        assertThat(CallReducedEnding.endProposes(canRetry = false, voicemailOffer = null)).isFalse()
    }

    @Test
    fun `elle se lit environ 0,9 s puis se resorbe en 0,42 s vers 0,6, et tient dans la tenue de ENDED`() {
        assertThat(CallReducedEnding.HOLD_MILLIS).isEqualTo(900L)
        assertThat(CallReducedEnding.exitMillis(reduceMotion = false)).isEqualTo(420)
        assertThat(CallReducedEnding.exitScale(reduceMotion = false)).isEqualTo(0.6f)
        assertThat(CallReducedEnding.HOLD_MILLIS + CallReducedEnding.exitMillis(false))
            .isAtMost(CallStatusLabelLaw.ENDED_AUTO_DISMISS_MILLIS)
    }

    @Test
    fun `avec les animations reduites, un fondu seul sans rétrécissement, plus court`() {
        assertThat(CallReducedEnding.exitScale(reduceMotion = true)).isEqualTo(1f)
        assertThat(CallReducedEnding.exitMillis(reduceMotion = true)).isLessThan(420)
        assertThat(CallReducedEnding.exitMillis(reduceMotion = true)).isGreaterThan(0)
        assertThat(CallReducedEnding.HOLD_MILLIS + CallReducedEnding.exitMillis(true))
            .isAtMost(CallStatusLabelLaw.ENDED_AUTO_DISMISS_MILLIS)
    }

    @Test
    fun `un echec se dit termine, les autres motifs gardent le leur`() {
        assertThat(CallReducedEnding.motive(CallEndReason.Failed("boom"))).isEqualTo(CallEndMotive.Remote)
        assertThat(CallReducedEnding.motive(CallEndReason.Remote)).isEqualTo(CallEndMotive.Remote)
        assertThat(CallReducedEnding.motive(CallEndReason.Local)).isEqualTo(CallEndMotive.Local)
        assertThat(CallReducedEnding.motive(CallEndReason.Rejected)).isEqualTo(CallEndMotive.Rejected)
        assertThat(CallReducedEnding.motive(CallEndReason.Missed)).isEqualTo(CallEndMotive.Missed)
        assertThat(CallReducedEnding.motive(CallEndReason.ConnectionLost)).isEqualTo(CallEndMotive.ConnectionLost)
        assertThat(CallReducedEnding.motive(null)).isEqualTo(CallEndMotive.Local)
    }

    @Test
    fun `TalkBack lit le motif puis la durée quand l'appel s'était connecté`() {
        assertThat(CallReducedEnding.spoken("Appel terminé", "1 minute 28 secondes")).isEqualTo("Appel terminé, 1 minute 28 secondes")
        assertThat(CallReducedEnding.spoken("Appel terminé", null)).isEqualTo("Appel terminé")
        assertThat(CallReducedEnding.spoken("Appel terminé", "")).isEqualTo("Appel terminé")
    }
}
