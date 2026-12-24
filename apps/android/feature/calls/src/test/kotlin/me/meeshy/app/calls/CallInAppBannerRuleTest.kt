package me.meeshy.app.calls

import androidx.compose.animation.core.AnimationVector1D
import androidx.compose.animation.core.VectorConverter
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.call.DockRect
import me.meeshy.sdk.model.call.IncomingCallAnswer
import me.meeshy.sdk.model.call.IncomingPreAnswer
import me.meeshy.sdk.model.call.VideoFilterPreset
import me.meeshy.sdk.model.call.effects.CallEffectsModeRule
import me.meeshy.ui.theme.MeeshyMotion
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
            CallBannerControl.Microphone,
            CallBannerControl.Message, CallBannerControl.Decline, CallBannerControl.Answer,
        ).inOrder()
    }

    @Test fun `the banner draws the filter at its place, for a video call`() {
        assertThat(CallInAppBannerRule.shown(isVideo = true, canReply = true)).containsExactly(
            CallBannerControl.Microphone, CallBannerControl.Camera, CallBannerControl.Filter,
            CallBannerControl.Message, CallBannerControl.Decline, CallBannerControl.Answer,
        ).inOrder()
    }

    @Test fun `an audio call draws no filter, nothing in it can be set`() {
        assertThat(CallInAppBannerRule.shown(isVideo = false, canReply = true)).containsExactly(
            CallBannerControl.Microphone,
            CallBannerControl.Message, CallBannerControl.Decline, CallBannerControl.Answer,
        ).inOrder()
    }

    @Test fun `the filter tray of a video call lists every look and no voice entry`() {
        assertThat(CallInAppBannerRule.filterTray(isVideo = true)).isEqualTo(CallEffectsModeRule.colors)
    }

    @Test fun `an audio call has no tray`() {
        assertThat(CallInAppBannerRule.filterTray(isVideo = false)).isEmpty()
    }

    @Test fun `the voice isolation is stated on a video call, never offered as a control`() {
        assertThat(CallInAppBannerRule.statesVoiceIsolation(isVideo = true)).isTrue()
        assertThat(CallInAppBannerRule.statesVoiceIsolation(isVideo = false)).isFalse()
    }

    @Test fun `only a look other than natural lights the filter control`() {
        assertThat(CallInAppBannerRule.filterIsLit(VideoFilterPreset.Natural)).isFalse()
        assertThat(CallInAppBannerRule.filterIsLit(VideoFilterPreset.Warm)).isTrue()
    }

    @Test fun `the caller video replaces the avatar only once it plays`() {
        assertThat(CallInAppBannerRule.showsAvatar(previewPlaysVideo = false)).isTrue()
        assertThat(CallInAppBannerRule.showsAvatar(previewPlaysVideo = true)).isFalse()
    }

    @Test fun `a decline with nowhere to write drops the message control`() {
        assertThat(CallInAppBannerRule.shown(isVideo = false, canReply = false)).containsExactly(
            CallBannerControl.Microphone, CallBannerControl.Decline, CallBannerControl.Answer,
        ).inOrder()
    }

    @Test fun `a roomy row keeps the card margin around its controls`() {
        assertThat(CallInAppBannerRule.controlsInsetDp(rowWidthDp = 400f, controls = 6, targetDp = 48f, marginDp = 12f)).isEqualTo(12f)
    }

    @Test fun `a narrow row gives up just enough margin for six controls to keep their 48 dp`() {
        assertThat(CallInAppBannerRule.controlsInsetDp(rowWidthDp = 304f, controls = 6, targetDp = 48f, marginDp = 12f)).isEqualTo(8f)
    }

    @Test fun `a row too narrow for every target gives up the whole margin, never a negative one`() {
        assertThat(CallInAppBannerRule.controlsInsetDp(rowWidthDp = 260f, controls = 6, targetDp = 48f, marginDp = 12f)).isEqualTo(0f)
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

    // #24325 — la poignée tirée vers le bas ÉTIRE la carte : mêmes vecteurs qu'iOS (`CallInAppBannerRuleTests`, #24303).

    @Test fun `the card never moves downward, it stretches`() {
        assertThat(CallInAppBannerRule.dragOffsetDp(40f)).isEqualTo(0f)
        assertThat(CallInAppBannerRule.dragOffsetDp(200f)).isEqualTo(0f)
    }

    @Test fun `upward the card follows the finger with an elastic resistance up to its stop, as on iOS`() {
        val up = CallInAppBannerRule.dragOffsetDp(-80f)
        assertThat(up).isLessThan(-30f)
        assertThat(up).isGreaterThan(-80f)
        assertThat(CallInAppBannerRule.dragOffsetDp(-400f)).isGreaterThan(-160f)
        assertThat(CallInAppBannerRule.dragOffsetDp(-10_000f)).isGreaterThan(-CallInAppBannerRule.UP_LIMIT_DP)
    }

    @Test fun `stretch follows the finger then resists, bounded by the room left`() {
        val room = 600f
        assertThat(CallInAppBannerStretch.stretchDp(20f, room)).isGreaterThan(18f)
        assertThat(CallInAppBannerStretch.stretchDp(400f, room)).isLessThan(300f)
        assertThat(CallInAppBannerStretch.stretchDp(120f, room)).isLessThan(CallInAppBannerStretch.stretchDp(200f, room))
        assertThat(CallInAppBannerStretch.stretchDp(10_000f, room)).isLessThan(room)
        assertThat(CallInAppBannerStretch.stretchDp(-80f, room)).isEqualTo(0f)
    }

    @Test fun `released without a decision the card springs back from either side, never under reduced motion`() {
        assertThat(CallInAppBannerRule.settlesBySpring(translationDp = 120f, reduceMotion = false)).isTrue()
        assertThat(CallInAppBannerRule.settlesBySpring(translationDp = -18f, reduceMotion = false)).isTrue()
        assertThat(CallInAppBannerRule.settlesBySpring(translationDp = 0f, reduceMotion = false)).isFalse()
        assertThat(CallInAppBannerRule.settlesBySpring(translationDp = 120f, reduceMotion = true)).isFalse()
    }

    @Test fun `the stretched card takes the full screen shape as it grows`() {
        assertThat(CallInAppBannerStretch.progress(0f, 600f)).isEqualTo(0f)
        assertThat(CallInAppBannerStretch.progress(300f, 600f)).isEqualTo(0.5f)
        assertThat(CallInAppBannerStretch.progress(900f, 600f)).isEqualTo(1f)
        assertThat(CallInAppBannerStretch.progress(50f, 0f)).isEqualTo(0f)
        assertThat(CallInAppBannerStretch.cornerRadiusDp(0f, restingDp = 20f)).isEqualTo(20f)
        assertThat(CallInAppBannerStretch.cornerRadiusDp(1f, restingDp = 20f)).isEqualTo(0f)
        assertThat(CallInAppBannerStretch.marginScale(0f)).isEqualTo(1f)
        assertThat(CallInAppBannerStretch.marginScale(0.25f)).isEqualTo(0.75f)
    }

    @Test fun `the room is what separates the card from the bottom of the window`() {
        assertThat(CallInAppBannerStretch.roomDp(windowHeightDp = 800f, cardBottomDp = 260f)).isEqualTo(540f)
        assertThat(CallInAppBannerStretch.roomDp(windowHeightDp = 200f, cardBottomDp = 260f)).isEqualTo(0f)
    }

    // #24325 — l'écran d'appel part du cadre étiré (iOS `CallPipMorph.handOff`).

    @Test fun `the call screen grows from the stretched card to the whole window`() {
        val origin = CallBannerOrigin(DockRect(x = 8f, y = 40f, width = 344f, height = 400f), cornerRadiusPx = 10f)

        assertThat(CallBannerReveal.shape(origin, width = 360f, height = 800f, progress = 0f).frame).isEqualTo(origin.frame)
        assertThat(CallBannerReveal.shape(origin, width = 360f, height = 800f, progress = 1f).frame).isEqualTo(DockRect(0f, 0f, 360f, 800f))
        assertThat(CallBannerReveal.shape(origin, width = 360f, height = 800f, progress = 0.5f).cornerRadius).isEqualTo(5f)
        assertThat(CallBannerReveal.shape(origin, width = 360f, height = 800f, progress = 1.1f).frame).isEqualTo(DockRect(0f, 0f, 360f, 800f))
    }

    // iOS `CallFormMorph.shape` (#24303) : le contenu remplit la forme, centré sur elle, et grandit avec elle.

    @Test fun `the content fills the stretched frame, centred on it, then the whole window`() {
        val vignette = CallBannerOrigin(DockRect(x = 290f, y = 200f, width = 90f, height = 160f), cornerRadiusPx = 20f)

        val start = CallBannerReveal.shape(vignette, width = 400f, height = 800f, progress = 0f)
        assertThat(start.scale).isWithin(0.0001f).of(0.225f)
        assertThat(start.offsetX).isEqualTo(135f)
        assertThat(start.offsetY).isEqualTo(-120f)
        assertThat(start.cornerRadius).isEqualTo(20f)

        val end = CallBannerReveal.shape(vignette, width = 400f, height = 800f, progress = 1f)
        assertThat(end.scale).isEqualTo(1f)
        assertThat(end.offsetX).isEqualTo(0f)
        assertThat(end.offsetY).isEqualTo(0f)
        assertThat(end.cornerRadius).isEqualTo(0f)
    }

    @Test fun `the content scale covers the frame without a band, whichever side is tighter`() {
        assertThat(CallBannerReveal.contentScale(DockRect(0f, 0f, 100f, 400f), width = 400f, height = 800f)).isEqualTo(0.5f)
        assertThat(CallBannerReveal.contentScale(DockRect(0f, 0f, 400f, 800f), width = 400f, height = 800f)).isEqualTo(1f)
        assertThat(CallBannerReveal.contentScale(DockRect(0f, 0f, 10f, 10f), width = 0f, height = 800f)).isEqualTo(1f)
    }

    // iOS `CallPipMorph.expansionSpring` (response 0.45, damping 0.82) : un amorti franc, et l'écran d'en dessous tenu
    // tant que le ressort n'est pas posé — sinon un trou paraît autour du cadre avant la fin.

    @Test fun `the screen grows on the iOS expansion spring`() {
        assertThat(CallBannerReveal.expansion()).isEqualTo(MeeshyMotion.springFor<Float>(0.45f, 0.82f))
    }

    @Test fun `the screen underneath is held as long as the expansion spring runs`() {
        val nanos = CallBannerReveal.expansion().vectorize(Float.VectorConverter)
            .getDurationNanos(AnimationVector1D(0f), AnimationVector1D(1f), AnimationVector1D(0f))

        assertThat(nanos / 1_000_000).isAtMost(CALL_BANNER_REVEAL_MILLIS.toLong())
    }

    @Test fun `reduced motion hands off nothing, the screen simply arrives`() {
        val origin = CallBannerOrigin(DockRect(0f, 0f, 10f, 10f), cornerRadiusPx = 1f)

        assertThat(CallBannerReveal.handOff(origin, reduceMotion = true)).isNull()
        assertThat(CallBannerReveal.handOff(origin, reduceMotion = false)).isEqualTo(origin)
    }
}
