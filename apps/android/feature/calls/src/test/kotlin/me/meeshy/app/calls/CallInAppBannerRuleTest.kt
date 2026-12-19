package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.call.IncomingCallAnswer
import me.meeshy.sdk.model.call.IncomingPreAnswer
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

    @Test fun `the banner draws every incoming control but the filter, in the same order`() {
        assertThat(CallInAppBannerRule.shown(isVideo = true, canReply = true)).containsExactly(
            CallBannerControl.Microphone, CallBannerControl.Camera,
            CallBannerControl.Message, CallBannerControl.Decline, CallBannerControl.Answer,
        ).inOrder()
        assertThat(CallInAppBannerRule.shown(isVideo = false, canReply = true)).containsExactly(
            CallBannerControl.Microphone, CallBannerControl.Message, CallBannerControl.Decline, CallBannerControl.Answer,
        ).inOrder()
    }

    @Test fun `a decline with nowhere to write drops the message control`() {
        assertThat(CallInAppBannerRule.shown(isVideo = false, canReply = false)).containsExactly(
            CallBannerControl.Microphone, CallBannerControl.Decline, CallBannerControl.Answer,
        ).inOrder()
    }

    @Test fun `answering a video call as offered asks the camera, without video or on audio it does not`() {
        assertThat(CallInAppBannerRule.asksCamera(IncomingPreAnswer(), isVideo = true)).isTrue()
        assertThat(CallInAppBannerRule.asksCamera(IncomingPreAnswer(cameraOn = false), isVideo = true)).isFalse()
        assertThat(CallInAppBannerRule.asksCamera(IncomingPreAnswer(), isVideo = false)).isFalse()
    }

    @Test fun `answered from the banner, a call carrying my video lands in the vignette, any other in the pill`() {
        val asOffered = IncomingPreAnswer()
        assertThat(CallInAppBannerRule.landing(asOffered, isVideo = true, answer = IncomingCallAnswer.Answer)).isEqualTo(CallBannerReduction.Vignette)
        assertThat(CallInAppBannerRule.landing(asOffered, isVideo = false, answer = IncomingCallAnswer.Answer)).isEqualTo(CallBannerReduction.Pill)
        assertThat(CallInAppBannerRule.landing(IncomingPreAnswer(cameraOn = false), isVideo = true, answer = IncomingCallAnswer.Answer))
            .isEqualTo(CallBannerReduction.Pill)
        assertThat(CallInAppBannerRule.landing(asOffered, isVideo = true, answer = IncomingCallAnswer.AnswerAudioOnly)).isEqualTo(CallBannerReduction.Pill)
    }

    @Test fun `a refused microphone hangs up, so nothing lands`() {
        assertThat(CallInAppBannerRule.landing(IncomingPreAnswer(), isVideo = true, answer = IncomingCallAnswer.HangUp)).isNull()
    }

    @Test fun `the banner shows for a ringing call off the call screen until it is stowed`() {
        assertThat(CallInAppBannerRule.showsBanner(CallStatus.INCOMING, onCallScreen = false, stowed = false)).isTrue()
        assertThat(CallInAppBannerRule.showsBanner(CallStatus.INCOMING, onCallScreen = false, stowed = true)).isFalse()
        assertThat(CallInAppBannerRule.showsBanner(CallStatus.INCOMING, onCallScreen = true, stowed = false)).isFalse()
        assertThat(CallInAppBannerRule.showsBanner(CallStatus.CONNECTED, onCallScreen = false, stowed = false)).isFalse()
    }

    @Test fun `a stowed ringing call stays in the pill until it stops ringing`() {
        assertThat(CallInAppBannerRule.showsStowedPill(CallStatus.INCOMING, onCallScreen = false, stowed = true)).isTrue()
        assertThat(CallInAppBannerRule.showsStowedPill(CallStatus.INCOMING, onCallScreen = false, stowed = false)).isFalse()
        assertThat(CallInAppBannerRule.showsStowedPill(CallStatus.ENDED, onCallScreen = false, stowed = true)).isFalse()
    }
}
