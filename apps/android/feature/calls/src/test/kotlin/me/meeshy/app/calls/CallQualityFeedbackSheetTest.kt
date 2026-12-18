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

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CallQualityFeedbackSheetTest {
    @get:Rule val rule = createComposeRule()

    @Test
    fun `a good rating is sent at once without reasons`() {
        var sent: CallQualityFeedback? = null
        rule.setContent { MeeshyTheme { CallQualityFeedbackSheet("c1", onSubmit = { sent = it }, onSkip = {}) } }
        rule.onNodeWithText("Echo").assertDoesNotExist()
        rule.onNodeWithContentDescription("4 of 5 stars").performClick()
        assertThat(sent?.rating).isEqualTo(4)
        assertThat(sent?.issues).isEmpty()
        assertThat(sent?.callId).isEqualTo("c1")
    }

    @Test
    fun `a low rating opens the reasons and sends only on Send`() {
        var sent: CallQualityFeedback? = null
        rule.setContent { MeeshyTheme { CallQualityFeedbackSheet("c1", onSubmit = { sent = it }, onSkip = {}) } }
        rule.onNodeWithText("Send").assertDoesNotExist()
        rule.onNodeWithContentDescription("2 of 5 stars").performClick()
        assertThat(sent).isNull()
        rule.onNodeWithText("Echo").assertIsDisplayed().performClick()
        rule.onNodeWithText("Send").performClick()
        assertThat(sent?.rating).isEqualTo(2)
        assertThat(sent?.issues).containsExactly(CallFeedbackIssue.ECHO)
    }

    @Test
    fun `an audio call offers no video reasons, a video call does`() {
        rule.setContent { MeeshyTheme { CallQualityFeedbackSheet("c1", onSubmit = {}, onSkip = {}, isVideo = false) } }
        rule.onNodeWithContentDescription("1 of 5 stars").performClick()
        rule.onNodeWithText("Echo").assertIsDisplayed()
        rule.onNodeWithText("Video quality").assertDoesNotExist()
    }

    @Test
    fun `skip does not submit`() {
        var skipped = false
        var sent = false
        rule.setContent { MeeshyTheme { CallQualityFeedbackSheet("c1", onSubmit = { sent = true }, onSkip = { skipped = true }) } }
        rule.onNodeWithText("Not now").performClick()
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
}
