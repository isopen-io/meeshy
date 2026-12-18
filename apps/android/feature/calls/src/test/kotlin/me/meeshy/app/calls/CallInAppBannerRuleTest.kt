package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class CallInAppBannerRuleTest {

    @Test fun `a pull of 200 dp or more answers and opens full screen`() {
        assertThat(CallInAppBannerRule.dragOutcome(translationDp = 200f, predictedTranslationDp = 200f)).isEqualTo(CallBannerDrag.Open)
        assertThat(CallInAppBannerRule.dragOutcome(translationDp = 199f, predictedTranslationDp = 199f)).isEqualTo(CallBannerDrag.Settle)
    }

    @Test fun `a hard downward flick opens even after a short pull`() {
        assertThat(CallInAppBannerRule.dragOutcome(translationDp = 40f, predictedTranslationDp = 320f)).isEqualTo(CallBannerDrag.Open)
        assertThat(CallInAppBannerRule.dragOutcome(translationDp = 40f, predictedTranslationDp = 319f)).isEqualTo(CallBannerDrag.Settle)
    }

    @Test fun `a short upward course or a small upward flick stows the call`() {
        assertThat(CallInAppBannerRule.dragOutcome(translationDp = -24f, predictedTranslationDp = -24f)).isEqualTo(CallBannerDrag.Stow)
        assertThat(CallInAppBannerRule.dragOutcome(translationDp = -5f, predictedTranslationDp = -80f)).isEqualTo(CallBannerDrag.Stow)
        assertThat(CallInAppBannerRule.dragOutcome(translationDp = -23f, predictedTranslationDp = -79f)).isEqualTo(CallBannerDrag.Settle)
    }

    @Test fun `a small movement settles back`() {
        assertThat(CallInAppBannerRule.dragOutcome(translationDp = 0f, predictedTranslationDp = 0f)).isEqualTo(CallBannerDrag.Settle)
        assertThat(CallInAppBannerRule.dragOutcome(translationDp = 60f, predictedTranslationDp = 120f)).isEqualTo(CallBannerDrag.Settle)
    }

    @Test fun `the predicted travel extends the pull by the flick horizon`() {
        assertThat(CallInAppBannerRule.predicted(translationDp = 40f, velocityDpPerSecond = 1120f)).isWithin(0.01f).of(320f)
    }

    @Test fun `the incoming controls are microphone, camera on video, filter, message, decline, answer`() {
        assertThat(CallInAppBannerRule.controls(isVideo = true)).containsExactly(
            CallBannerControl.Microphone, CallBannerControl.Camera, CallBannerControl.Filter,
            CallBannerControl.Message, CallBannerControl.Decline, CallBannerControl.Answer,
        ).inOrder()
        assertThat(CallInAppBannerRule.controls(isVideo = false)).containsExactly(
            CallBannerControl.Microphone, CallBannerControl.Filter,
            CallBannerControl.Message, CallBannerControl.Decline, CallBannerControl.Answer,
        ).inOrder()
    }

    @Test fun `the banner draws decline then answer, whatever the media`() {
        assertThat(CallInAppBannerRule.shown(isVideo = true)).containsExactly(CallBannerControl.Decline, CallBannerControl.Answer).inOrder()
        assertThat(CallInAppBannerRule.shown(isVideo = false)).containsExactly(CallBannerControl.Decline, CallBannerControl.Answer).inOrder()
    }

    @Test fun `answering from the banner reduces audio to the pill and video to the vignette`() {
        assertThat(CallInAppBannerRule.reductionAfterAnswer(isVideo = false)).isEqualTo(CallBannerReduction.Pill)
        assertThat(CallInAppBannerRule.reductionAfterAnswer(isVideo = true)).isEqualTo(CallBannerReduction.Vignette)
    }

    @Test fun `the banner shows for a ringing call off the call screen until it is stowed`() {
        assertThat(CallInAppBannerRule.showsBanner(CallStatus.INCOMING, onCallScreen = false, stowed = false)).isTrue()
        assertThat(CallInAppBannerRule.showsBanner(CallStatus.INCOMING, onCallScreen = false, stowed = true)).isFalse()
        assertThat(CallInAppBannerRule.showsBanner(CallStatus.INCOMING, onCallScreen = true, stowed = false)).isFalse()
        assertThat(CallInAppBannerRule.showsBanner(CallStatus.CONNECTED, onCallScreen = false, stowed = false)).isFalse()
    }

    @Test fun `stowing keeps the call ringing in the pill and never declines`() {
        assertThat(CallInAppBannerRule.showsStowedPill(CallStatus.INCOMING, onCallScreen = false, stowed = true)).isTrue()
        assertThat(CallInAppBannerRule.showsStowedPill(CallStatus.INCOMING, onCallScreen = false, stowed = false)).isFalse()
        assertThat(CallInAppBannerRule.showsStowedPill(CallStatus.ENDED, onCallScreen = false, stowed = true)).isFalse()
        assertThat(CallInAppBannerRule.STOW_KEEPS_RINGING).isTrue()
    }

    @Test fun `answer then reduce waits for the call to leave the ring and gives up when it ends`() {
        assertThat(CallInAppBannerRule.reduceStep(CallStatus.INCOMING, onCallScreen = true)).isEqualTo(CallBannerReduceStep.Wait)
        assertThat(CallInAppBannerRule.reduceStep(CallStatus.CONNECTING, onCallScreen = false)).isEqualTo(CallBannerReduceStep.Wait)
        assertThat(CallInAppBannerRule.reduceStep(CallStatus.CONNECTING, onCallScreen = true)).isEqualTo(CallBannerReduceStep.Reduce)
        assertThat(CallInAppBannerRule.reduceStep(CallStatus.CONNECTED, onCallScreen = true)).isEqualTo(CallBannerReduceStep.Reduce)
        assertThat(CallInAppBannerRule.reduceStep(CallStatus.ENDED, onCallScreen = true)).isEqualTo(CallBannerReduceStep.GiveUp)
        assertThat(CallInAppBannerRule.reduceStep(CallStatus.IDLE, onCallScreen = false)).isEqualTo(CallBannerReduceStep.GiveUp)
    }
}
