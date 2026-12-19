package me.meeshy.app.calls

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.call.CallFeedbackIssue
import me.meeshy.sdk.model.call.CallQualityFeedback
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** La carte de note, lue comme iOS `CallFeedbackCard` la dessine : titre nommé, ✕ « Plus tard », motifs sous une note basse. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class CallQualityFeedbackSheetTest {
    @get:Rule val rule = createComposeRule()

    @Test
    fun `a good rating is sent at once without reasons`() {
        var sent: CallQualityFeedback? = null
        rule.setContent { MeeshyTheme { CallQualityFeedbackSheet("c1", onSubmit = { sent = it }, onSkip = {}) } }
        rule.onNodeWithText("Echo").assertDoesNotExist()
        rule.onNodeWithContentDescription("4 out of 5").performClick()
        assertThat(sent?.rating).isEqualTo(4)
        assertThat(sent?.issues).isEmpty()
        assertThat(sent?.callId).isEqualTo("c1")
    }

    @Test
    fun `a low rating opens the reasons under their question and sends only on Send`() {
        var sent: CallQualityFeedback? = null
        rule.setContent { MeeshyTheme { CallQualityFeedbackSheet("c1", onSubmit = { sent = it }, onSkip = {}) } }
        rule.onNodeWithText("Send").assertDoesNotExist()
        rule.onNodeWithText("What went wrong?").assertDoesNotExist()
        rule.onNodeWithContentDescription("2 out of 5").performClick()
        assertThat(sent).isNull()
        rule.onNodeWithText("What went wrong?").assertIsDisplayed()
        rule.onNodeWithText("Echo").assertIsDisplayed().performClick()
        rule.onNodeWithText("Send").performClick()
        assertThat(sent?.rating).isEqualTo(2)
        assertThat(sent?.issues).containsExactly(CallFeedbackIssue.ECHO)
    }

    @Test
    fun `an audio call offers no video reasons, a video call does`() {
        rule.setContent { MeeshyTheme { CallQualityFeedbackSheet("c1", onSubmit = {}, onSkip = {}, isVideo = false) } }
        rule.onNodeWithContentDescription("1 out of 5").performClick()
        rule.onNodeWithText("Poor audio").assertIsDisplayed()
        rule.onNodeWithText("Frozen or blurry video").assertDoesNotExist()
        rule.onNodeWithText("Audio and video out of sync").assertDoesNotExist()
    }

    @Test
    fun `a video call offers the video and sync reasons`() {
        rule.setContent { MeeshyTheme { CallQualityFeedbackSheet("c1", onSubmit = {}, onSkip = {}, isVideo = true) } }
        rule.onNodeWithContentDescription("1 out of 5").performClick()
        rule.onNodeWithText("Frozen or blurry video").assertIsDisplayed()
        rule.onNodeWithText("Audio and video out of sync").assertIsDisplayed()
    }

    @Test
    fun `the title names the peer, and asks plainly without a name`() {
        rule.setContent {
            MeeshyTheme { CallQualityFeedbackSheet("c1", onSubmit = {}, onSkip = {}, peerName = "Ana") }
        }
        rule.onNodeWithText("How was your call with Ana?").assertIsDisplayed()
    }

    @Test
    fun `a blank name asks how the call was`() {
        rule.setContent {
            MeeshyTheme { CallQualityFeedbackSheet("c1", onSubmit = {}, onSkip = {}, peerName = " ") }
        }
        rule.onNodeWithText("How was the call?").assertIsDisplayed()
    }

    @Test
    fun `the close cross is Not now and does not submit`() {
        var skipped = false
        var sent = false
        rule.setContent { MeeshyTheme { CallQualityFeedbackSheet("c1", onSubmit = { sent = true }, onSkip = { skipped = true }) } }
        rule.onNodeWithContentDescription("Not now").performClick()
        assertThat(skipped).isTrue()
        assertThat(sent).isFalse()
    }

    @Test
    fun `the card withdraws itself without a gesture and sends nothing`() {
        var skipped = false
        var sent = false
        rule.mainClock.autoAdvance = false
        rule.setContent {
            MeeshyTheme {
                CallQualityFeedbackSheet("c1", onSubmit = { sent = true }, onSkip = { skipped = true }, idleTimeoutMillis = 20_000L)
            }
        }
        rule.mainClock.advanceTimeBy(19_000L)
        assertThat(skipped).isFalse()
        rule.mainClock.advanceTimeBy(2_000L)
        assertThat(skipped).isTrue()
        assertThat(sent).isFalse()
    }

    @Test
    fun `a low rating being written is never withdrawn by the idle timeout`() {
        var skipped = false
        rule.mainClock.autoAdvance = false
        rule.setContent {
            MeeshyTheme {
                CallQualityFeedbackSheet("c1", onSubmit = {}, onSkip = { skipped = true }, idleTimeoutMillis = 20_000L)
            }
        }
        rule.mainClock.advanceTimeBy(5_000L)
        rule.onNodeWithContentDescription("2 out of 5").performClick()
        rule.mainClock.advanceTimeBy(30_000L)
        assertThat(skipped).isFalse()
    }
}
