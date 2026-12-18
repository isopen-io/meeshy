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
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #23185 — la bannière : ranger ne refuse pas, refuser et répondre sont des cibles de 48 dp, TalkBack range en action. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CallInAppBannerSemanticsTest {
    @get:Rule val rule = createComposeRule()

    private class Spy {
        var answered = 0
        var declined = 0
        var stowed = 0
        var opened = 0
    }

    private fun show(spy: Spy, isVideo: Boolean = false) {
        rule.setContent {
            MeeshyTheme {
                CallInAppBanner(
                    visible = true,
                    callerName = "Alice",
                    peerAvatarUrl = null,
                    isVideo = isVideo,
                    onAnswer = { spy.answered++ },
                    onDecline = { spy.declined++ },
                    onStow = { spy.stowed++ },
                    onOpen = { spy.opened++ },
                )
            }
        }
    }

    @Test fun `the answer and decline discs are at least 48 dp`() {
        show(Spy())
        rule.onNodeWithContentDescription("Answer the call").assertWidthIsAtLeast(48.dp).assertHeightIsAtLeast(48.dp)
        rule.onNodeWithContentDescription("Decline the call").assertWidthIsAtLeast(48.dp).assertHeightIsAtLeast(48.dp)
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
