package me.meeshy.ui.component.recording

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import me.meeshy.sdk.model.media.CaptureLimits
import me.meeshy.sdk.model.waveform.VoiceRecordingSession
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class VoiceRecordingPillLimitTest {

    @get:Rule
    val compose = createComposeRule()

    private fun recordedFor(seconds: Double) = VoiceRecordingSession.idle().start().tick(seconds)

    private fun show(session: VoiceRecordingSession, limitSeconds: Double?) {
        compose.setContent {
            MeeshyTheme {
                VoiceRecordingPill(
                    session = session,
                    accentColor = Color.Blue,
                    onCancel = {},
                    onStop = {},
                    onSend = {},
                    limitSeconds = limitSeconds,
                )
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `a 1-07 voice take shows that 8 seconds are left before 1-15`() {
        show(recordedFor(67.2), CaptureLimits.VOICE_RECORDING_MAX_SECONDS)

        compose.onNodeWithText("1:07").assertIsDisplayed()
        compose.onNodeWithText("8 s left").assertIsDisplayed()
    }

    @Test
    fun `before 1-05 the voice take shows only its clock`() {
        show(recordedFor(64.0), CaptureLimits.VOICE_RECORDING_MAX_SECONDS)

        compose.onNodeWithText("1:04").assertIsDisplayed()
        compose.onNodeWithText("s left", substring = true).assertDoesNotExist()
    }

    @Test
    fun `a pill without a ceiling, the story and post voice, never counts down`() {
        show(recordedFor(70.0), null)

        compose.onNodeWithText("1:10").assertIsDisplayed()
        compose.onNodeWithText("s left", substring = true).assertDoesNotExist()
    }
}
