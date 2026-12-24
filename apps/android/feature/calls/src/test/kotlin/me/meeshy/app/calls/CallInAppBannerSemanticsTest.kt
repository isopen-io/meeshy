package me.meeshy.app.calls

import android.content.Context
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertHasNoClickAction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasStateDescription
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.call.IncomingPreAnswer
import me.meeshy.sdk.model.call.VideoFilterPreset
import me.meeshy.sdk.model.call.effects.CallEffectsModeRule
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #23185 — la bannière : ranger ne refuse pas, chaque contrôle est une cible de 48 dp, micro et caméra sont des choix
 * d'avant le décroché qui ne répondent ni ne refusent, « Message » n'existe que si le refus a où écrire.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CallInAppBannerSemanticsTest {
    @get:Rule val rule = createComposeRule()
    private val context: Context = ApplicationProvider.getApplicationContext()

    private class Spy {
        var answered = 0
        var answeredFrom: CallBannerOrigin? = null
        var declined = 0
        var stowed = 0
        var opened = 0
        var expanded = 0
        var origin: CallBannerOrigin? = null
        var microphone = 0
        var camera = 0
        var message = 0
        var sound = 0
        val filters = mutableListOf<VideoFilterPreset>()
    }

    private fun show(
        spy: Spy,
        isVideo: Boolean = false,
        choice: IncomingPreAnswer = IncomingPreAnswer(),
        canReply: Boolean = true,
        selectedFilter: VideoFilterPreset = VideoFilterPreset.Natural,
        callerPreview: (@androidx.compose.runtime.Composable () -> Unit)? = null,
        soundOffered: Boolean = false,
        callerBackdrop: (@androidx.compose.runtime.Composable (Modifier) -> Unit)? = null,
    ) {
        rule.setContent {
            MeeshyTheme {
                CallInAppBanner(
                    visible = true,
                    callerName = "Alice",
                    peerAvatarUrl = null,
                    isVideo = isVideo,
                    choice = choice,
                    actions = CallInAppBannerActions(
                        onAnswer = { from ->
                            spy.answered++
                            spy.answeredFrom = from
                        },
                        onDecline = { spy.declined++ },
                        onStow = { spy.stowed++ },
                        onOpen = { origin ->
                            spy.opened++
                            spy.origin = origin
                        },
                        onExpand = { spy.expanded++ },
                        onToggleMicrophone = { spy.microphone++ },
                        onToggleCamera = { spy.camera++ },
                        onMessage = if (canReply) { { spy.message++ } } else null,
                        onApplyFilter = { spy.filters += it },
                        onToggleSound = { spy.sound++ },
                    ),
                    selectedFilter = selectedFilter,
                    callerPreview = callerPreview,
                    soundOffered = soundOffered,
                    callerBackdrop = callerBackdrop,
                )
            }
        }
    }

    @Test fun `every control of a video call is at least 48 dp`() {
        show(Spy(), isVideo = true)
        listOf("Answer the call", "Decline the call", "Mute microphone", "Turn off camera", "Filter", "Decline with a message").forEach {
            rule.onNodeWithContentDescription(it).assertWidthIsAtLeast(48.dp).assertHeightIsAtLeast(48.dp)
        }
    }

    @Test fun `tapping the discs answers and declines, nothing else`() {
        val spy = Spy()
        show(spy)
        rule.onNodeWithContentDescription("Answer the call").performClick()
        rule.onNodeWithContentDescription("Decline the call").performClick()

        assertThat(spy.answered).isEqualTo(1)
        assertThat(spy.declined).isEqualTo(1)
        assertThat(spy.stowed).isEqualTo(0)
    }

    @Test fun `the green button hands over the card as it stands in the window, the vignette leaves from it (24402)`() {
        val spy = Spy()
        show(spy, isVideo = true)
        val card = rule.onNode(hasContentDescription("Incoming video call, Alice")).fetchSemanticsNode().boundsInWindow

        rule.onNodeWithContentDescription("Answer the call").performClick()

        val from = checkNotNull(spy.answeredFrom).frame
        assertThat(from.x).isWithin(1f).of(card.left)
        assertThat(from.y).isWithin(1f).of(card.top)
        assertThat(from.width).isWithin(1f).of(card.width)
        assertThat(from.height).isWithin(1f).of(card.height)
        assertThat(checkNotNull(spy.answeredFrom).cornerRadiusPx).isGreaterThan(0f)
    }

    @Test fun `microphone and camera are choices before answering, they neither answer nor decline`() {
        val spy = Spy()
        show(spy, isVideo = true)
        rule.onNodeWithContentDescription("Mute microphone").performClick()
        rule.onNodeWithContentDescription("Turn off camera").performClick()

        assertThat(spy.microphone).isEqualTo(1)
        assertThat(spy.camera).isEqualTo(1)
        assertThat(spy.answered).isEqualTo(0)
        assertThat(spy.declined).isEqualTo(0)
    }

    @Test fun `a muted choice offers to unmute, a camera turned off offers to turn it on`() {
        show(Spy(), isVideo = true, choice = IncomingPreAnswer(microphoneOn = false, cameraOn = false))
        rule.onNodeWithContentDescription("Unmute microphone").assertExists()
        rule.onNodeWithContentDescription("Turn on camera").assertExists()
    }

    @Test fun `an audio call has no camera control`() {
        show(Spy(), isVideo = false)
        rule.onNodeWithContentDescription("Turn off camera").assertDoesNotExist()
    }

    @Test fun `decline with a message opens the replies without declining at once`() {
        val spy = Spy()
        show(spy)
        rule.onNodeWithContentDescription("Decline with a message").performClick()

        assertThat(spy.message).isEqualTo(1)
        assertThat(spy.declined).isEqualTo(0)
    }

    @Test fun `with nowhere to write, the message control is absent`() {
        show(Spy(), canReply = false)
        rule.onNodeWithContentDescription("Decline with a message").assertDoesNotExist()
    }

    @Test fun `TalkBack offers the stow action and stowing never declines`() {
        val spy = Spy()
        show(spy)
        rule.waitForIdle()
        val card = rule.onNode(hasContentDescription("Incoming call, Alice")).fetchSemanticsNode()
        val stow = card.config[SemanticsActions.CustomActions].first { it.label == "Tuck the call away" }.action
        rule.runOnIdle { stow() }

        assertThat(spy.stowed).isEqualTo(1)
        assertThat(spy.declined).isEqualTo(0)
        assertThat(spy.answered).isEqualTo(0)
    }

    @Test fun `the filter control opens a tray of the looks on a video call, the voice stated and not touchable`() {
        show(Spy(), isVideo = true)
        rule.onNodeWithContentDescription("Filter").performClick()

        rule.onNodeWithText("Voice Isolation on").assertIsDisplayed().assertHasNoClickAction()
        CallEffectsModeRule.colors.forEach { rule.onNodeWithText(context.getString(presetName(it))).assertExists() }
        rule.onNodeWithContentDescription("Answer the call").assertDoesNotExist()
    }

    @Test fun `an audio call draws no filter control and says nothing of the voice`() {
        show(Spy(), isVideo = false)

        rule.onNodeWithContentDescription("Filter").assertDoesNotExist()
        rule.onNodeWithText("Voice Isolation on").assertDoesNotExist()
    }

    @Test fun `the full screen button of the header has its TalkBack label, and neither answers nor declines`() {
        val spy = Spy()
        show(spy)
        rule.onNodeWithContentDescription("Full screen").assertHasClickAction().performClick()

        assertThat(spy.expanded).isEqualTo(1)
        assertThat(spy.answered).isEqualTo(0)
        assertThat(spy.opened).isEqualTo(0)
        assertThat(spy.stowed).isEqualTo(0)
        assertThat(spy.declined).isEqualTo(0)
    }

    @Test fun `touching the avatar shows the call full screen without answering it, as iOS expand`() {
        val spy = Spy()
        show(spy)
        rule.onNodeWithTag(CALL_BANNER_AVATAR_TAG, useUnmergedTree = true).performClick()

        assertThat(spy.expanded).isEqualTo(1)
        assertThat(spy.opened).isEqualTo(0)
        assertThat(spy.answered).isEqualTo(0)
    }

    @Test fun `the caller name is not part of the full screen button, as on iOS`() {
        val spy = Spy()
        show(spy)
        rule.onNodeWithText("Alice", useUnmergedTree = true).performClick()

        assertThat(spy.expanded).isEqualTo(0)
        assertThat(spy.opened).isEqualTo(0)
    }

    // La vidéo réelle remplit son cadre (`VideoRenderer(Modifier.fillMaxSize())`) : le faux aussi, sans quoi le toucher
    // tombe au coin du cadre arrondi, hors de sa forme, et ne mesure rien.
    @Test fun `the caller preview shows the call full screen without answering it`() {
        val spy = Spy()
        show(spy, isVideo = true, callerPreview = { Box(Modifier.fillMaxSize().testTag("caller-video")) })
        rule.onNodeWithTag("caller-video", useUnmergedTree = true).performClick()

        assertThat(spy.expanded).isEqualTo(1)
        assertThat(spy.opened).isEqualTo(0)
        assertThat(spy.answered).isEqualTo(0)
    }

    @Test fun `the preview sound button does not open full screen`() {
        val spy = Spy()
        show(spy, isVideo = true, soundOffered = true)
        rule.onNodeWithContentDescription("Turn sound on").performClick()

        assertThat(spy.expanded).isEqualTo(0)
        assertThat(spy.opened).isEqualTo(0)
    }

    @Test fun `choosing a look applies it and cancel brings the controls back`() {
        val spy = Spy()
        show(spy, isVideo = true)
        rule.onNodeWithContentDescription("Filter").performClick()
        rule.onNodeWithText("Golden").performScrollTo().performClick()
        rule.onNodeWithContentDescription("Cancel").performClick()

        assertThat(spy.filters).containsExactly(VideoFilterPreset.Golden)
        rule.onNodeWithContentDescription("Answer the call").assertExists()
        assertThat(spy.answered).isEqualTo(0)
    }

    @Test fun `the filter control says which look is on, as iOS gives its value`() {
        show(Spy(), isVideo = true, selectedFilter = VideoFilterPreset.Golden)
        rule.onNode(hasContentDescription("Filter") and hasStateDescription("Golden")).assertExists()
    }

    @Test fun `the look already chosen is the selected chip of the tray`() {
        show(Spy(), isVideo = true, selectedFilter = VideoFilterPreset.Golden)
        rule.onNodeWithContentDescription("Filter").performClick()

        rule.onNodeWithText("Golden").assertIsSelected()
        rule.onNodeWithText("Natural").assertIsNotSelected()
    }

    @Test fun `without a caller preview only the avatar shows`() {
        show(Spy(), isVideo = true)
        rule.onNodeWithTag(CALL_BANNER_AVATAR_TAG, useUnmergedTree = true).assertExists()
        rule.onNodeWithTag(CALL_BANNER_PREVIEW_TAG, useUnmergedTree = true).assertDoesNotExist()
    }

    @Test fun `a playing caller preview replaces the avatar`() {
        show(Spy(), isVideo = true, callerPreview = { Box(Modifier.testTag("caller-video")) })
        rule.onNodeWithTag(CALL_BANNER_PREVIEW_TAG, useUnmergedTree = true).assertExists()
        rule.onNodeWithTag("caller-video", useUnmergedTree = true).assertExists()
        rule.onNodeWithTag(CALL_BANNER_AVATAR_TAG, useUnmergedTree = true).assertDoesNotExist()
    }

    @Test fun `the preview sound button is offered with the preview and toggles only the sound`() {
        val spy = Spy()
        show(spy, isVideo = true, soundOffered = true)
        rule.onNodeWithContentDescription("Turn sound on").performClick()

        assertThat(spy.sound).isEqualTo(1)
        assertThat(spy.answered).isEqualTo(0)
    }

    @Test fun `no sound button without a preview to hear`() {
        show(Spy(), isVideo = true)
        rule.onNodeWithContentDescription("Turn sound on").assertDoesNotExist()
    }

    // #24325 — tirée vers le bas, la carte s'étire sous le doigt (elle ne glisse pas) et remet son cadre étiré.

    @Test fun `pulled down the card grows under the finger, its top staying put`() {
        show(Spy())
        val card = rule.onNode(hasContentDescription("Incoming call, Alice"))
        val resting = card.fetchSemanticsNode().boundsInRoot

        card.performTouchInput {
            down(center)
            moveBy(Offset(0f, 60f))
            moveBy(Offset(0f, 100f))
        }
        rule.waitForIdle()
        val pulled = card.fetchSemanticsNode().boundsInRoot

        assertThat(pulled.height).isGreaterThan(resting.height)
        assertThat(pulled.top).isAtMost(resting.top)
        card.performTouchInput { up() }
    }

    @Test fun `a long pull opens full screen and hands over the stretched frame`() {
        val spy = Spy()
        show(spy)
        val card = rule.onNode(hasContentDescription("Incoming call, Alice"))
        val resting = card.fetchSemanticsNode().boundsInRoot

        card.performTouchInput {
            down(center)
            moveBy(Offset(0f, 60f))
            moveBy(Offset(0f, 400f))
        }
        rule.waitForIdle()
        card.performTouchInput { up() }
        rule.waitForIdle()

        assertThat(spy.opened).isEqualTo(1)
        assertThat(checkNotNull(spy.origin).frame.height).isGreaterThan(resting.height)
    }

    // #24325 · iOS `CallPreviewBackdrop` — la vidéo de l'appelant tapisse la carte : tirée, la carte la découvre.

    @Test fun `the caller video lines the whole card, and a pull uncovers more of the caller`() {
        show(Spy(), isVideo = true, callerBackdrop = { modifier -> Box(modifier.testTag("backdrop")) })
        val card = rule.onNode(hasContentDescription("Incoming video call, Alice"))
        val backdrop = rule.onNodeWithTag("backdrop")
        val resting = backdrop.fetchSemanticsNode().boundsInRoot

        val plate = card.fetchSemanticsNode().boundsInRoot
        assertThat(resting.width).isWithin(1f).of(plate.width)
        assertThat(resting.height).isWithin(1f).of(plate.height)
        assertThat(resting.top).isWithin(1f).of(plate.top)

        card.performTouchInput {
            down(center)
            moveBy(Offset(0f, 60f))
            moveBy(Offset(0f, 100f))
        }
        rule.waitForIdle()

        assertThat(backdrop.fetchSemanticsNode().boundsInRoot.height).isGreaterThan(resting.height)
        card.performTouchInput { up() }
    }

    @Test fun `without the caller's consent nothing lines the card`() {
        show(Spy(), isVideo = true)
        rule.onNodeWithTag("backdrop").assertDoesNotExist()
    }
}
