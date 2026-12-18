package me.meeshy.app.calls

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.call.IncomingPreAnswer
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

    private class Spy {
        var answered = 0
        var declined = 0
        var stowed = 0
        var opened = 0
        var microphone = 0
        var camera = 0
        var message = 0
    }

    private fun show(
        spy: Spy,
        isVideo: Boolean = false,
        choice: IncomingPreAnswer = IncomingPreAnswer(),
        canReply: Boolean = true,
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
                        onAnswer = { spy.answered++ },
                        onDecline = { spy.declined++ },
                        onStow = { spy.stowed++ },
                        onOpen = { spy.opened++ },
                        onToggleMicrophone = { spy.microphone++ },
                        onToggleCamera = { spy.camera++ },
                        onMessage = if (canReply) { { spy.message++ } } else null,
                    ),
                )
            }
        }
    }

    @Test fun `every control of a video call is at least 48 dp`() {
        show(Spy(), isVideo = true)
        listOf("Answer the call", "Decline the call", "Mute microphone", "Turn off camera", "Decline with a message").forEach {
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
}
