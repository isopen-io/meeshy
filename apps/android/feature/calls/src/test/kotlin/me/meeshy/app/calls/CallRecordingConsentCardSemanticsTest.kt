package me.meeshy.app.calls

import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.call.CallRecordingKind
import me.meeshy.sdk.model.call.CallRecordingRegime
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CallRecordingConsentCardSemanticsTest {
    @get:Rule val rule = createComposeRule()

    private fun showQuestion(name: String = "Ana", kind: CallRecordingKind = CallRecordingKind.AUDIO, onAnswer: (Boolean) -> Unit = {}) =
        rule.setContent {
            MeeshyTheme { CallRecordingConsentQuestion(name, kind, onAnswer = onAnswer) }
        }

    @Test
    fun `the question then the two answers, with no line of its own in between (R2_2)`() {
        showQuestion()
        rule.onNodeWithText("Ana wants to record the call").assertIsDisplayed()
        rule.onNodeWithText("Recording only starts if everyone agrees, and it is then added to the conversation.").assertDoesNotExist()
        rule.onNodeWithText("Decline").assertIsDisplayed()
        rule.onNodeWithText("Accept").assertIsDisplayed()
    }

    @Test
    fun `a video request says so`() {
        showQuestion(kind = CallRecordingKind.VIDEO)
        rule.onNodeWithText("Ana wants to record the call on video").assertIsDisplayed()
    }

    @Test
    fun `an unnamed requester reads as a participant`() {
        showQuestion(name = "")
        rule.onNodeWithText("A participant wants to record the call").assertIsDisplayed()
    }

    @Test
    fun `both answers are at least 48dp tall and reach the callback`() {
        val answers = mutableListOf<Boolean>()
        showQuestion(onAnswer = { answers += it })

        rule.onNodeWithText("Decline").assertHeightIsAtLeast(48.dp).performClick()
        rule.onNodeWithText("Accept").assertHeightIsAtLeast(48.dp).performClick()

        assertThat(answers).containsExactly(false, true).inOrder()
    }

    @Test
    fun `the status pill stops from a button that says the word and keeps its full label (R3_3)`() {
        var stopped = 0
        rule.setContent {
            MeeshyTheme {
                CallRecordingStatusPill("Recording in progress", stopWord = "Stop", stopLabel = "Stop recording", onStop = { stopped++ })
            }
        }
        rule.onNodeWithText("Recording in progress").assertIsDisplayed()
        rule.onNodeWithText("Stop").assertIsDisplayed()
        rule.onNodeWithContentDescription("Stop recording").assertHeightIsAtLeast(48.dp).performClick()
        assertThat(stopped).isEqualTo(1)
    }

    @Test
    fun `the kind panel offers audio and video`() {
        val picked = mutableListOf<CallRecordingKind>()
        rule.setContent { MeeshyTheme { CallRecordingKindPanel(regime = CallRecordingRegime.Open, onPick = { picked += it }) } }
        rule.onNodeWithContentDescription("Video").performClick()
        rule.onNodeWithContentDescription("Audio").performClick()
        assertThat(picked).containsExactly(CallRecordingKind.VIDEO, CallRecordingKind.AUDIO).inOrder()
    }

    @Test
    fun `the kind panel says everyone must accept, and each chip starts the request at once`() {
        val picked = mutableListOf<CallRecordingKind>()
        rule.setContent { MeeshyTheme { CallRecordingKindPanel(regime = CallRecordingRegime.Open, onPick = { picked += it }) } }
        rule.onNodeWithText("Everyone must accept. Recording stops if someone joins.").assertIsDisplayed()
        rule.onNodeWithText("Audio").assertIsDisplayed().assertHeightIsAtLeast(48.dp)
        rule.onNodeWithText("Video").assertIsDisplayed().performClick()
        assertThat(picked).containsExactly(CallRecordingKind.VIDEO)
    }

    @Test
    fun `a refused regime writes why in place of the two choices (#22294)`() {
        rule.setContent { MeeshyTheme { CallRecordingKindPanel(regime = CallRecordingRegime.Refused, onPick = {}) } }
        rule.onNodeWithText("No recording: end-to-end encryption is on or could not be verified").assertIsDisplayed()
        rule.onNodeWithText("Everyone must accept. Recording stops if someone joins.").assertDoesNotExist()
        rule.onNodeWithText("Audio").assertDoesNotExist()
        rule.onNodeWithText("Video").assertDoesNotExist()
    }

    @Test
    fun `a regime not read yet offers no choice and claims no refusal`() {
        rule.setContent { MeeshyTheme { CallRecordingKindPanel(regime = CallRecordingRegime.Unread, onPick = {}) } }
        rule.onNodeWithText("Everyone must accept. Recording stops if someone joins.").assertIsDisplayed()
        rule.onNodeWithText("Audio").assertDoesNotExist()
        rule.onNodeWithText("Video").assertDoesNotExist()
    }

    @Test
    fun `opening the panel reads the regime once`() {
        var reads = 0
        rule.setContent { MeeshyTheme { CallRecordingKindPanel(regime = CallRecordingRegime.Unread, onPick = {}, onOpen = { reads++ }) } }
        rule.waitForIdle()
        assertThat(reads).isEqualTo(1)
    }

    @Test
    fun `the pill panel header closes and goes back from two labelled glass buttons`() {
        var back = 0
        var closed = 0
        rule.setContent {
            MeeshyTheme { CallPillPanel(title = "Record the call", onBack = { back++ }, onClose = { closed++ }) { } }
        }
        rule.onNodeWithText("Record the call").assertIsDisplayed()
        rule.onNodeWithContentDescription("Close").assertHeightIsAtLeast(48.dp).performClick()
        rule.onNodeWithContentDescription("Back to actions").assertHeightIsAtLeast(48.dp).performClick()
        assertThat(closed).isEqualTo(1)
        assertThat(back).isEqualTo(1)
    }
}
