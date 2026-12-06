package me.meeshy.ui.component.recording

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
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
class ComposerRecordingPlateTest {

    @get:Rule
    val compose = createComposeRule()

    private class Taps {
        val said = mutableListOf<String>()
    }

    private fun recordedFor(seconds: Double) = VoiceRecordingSession.idle().start().tick(seconds)

    private fun show(session: VoiceRecordingSession, limitSeconds: Double? = null): Taps {
        val taps = Taps()
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                ComposerRecordingPlate(
                    session = session,
                    accentColor = Color.Blue,
                    secondaryColor = Color.Magenta,
                    onCancel = { taps.said += "cancel" },
                    onKeep = { taps.said += "keep" },
                    onSend = { taps.said += "send" },
                    limitSeconds = limitSeconds,
                )
            }
        }
        compose.waitForIdle()
        return taps
    }

    @Test
    fun `toute la plaque est l'enregistreur, le minuteur en grand et l'onde sur 72 dp`() {
        show(recordedFor(2.4))

        compose.onNodeWithText("0:02").assertIsDisplayed()
        compose.onNodeWithTag(COMPOSER_RECORDING_WAVE_TAG).assertHeightIsEqualTo(72.dp)
    }

    @Test
    fun `les trois issues ont une cible d'au moins 44 dp`() {
        show(recordedFor(2.0))

        listOf("Cancel recording", "Stop and add to attachments", "Send voice message").forEach { label ->
            compose.onNodeWithContentDescription(label).assertWidthIsAtLeast(44.dp)
        }
    }

    @Test
    fun `une prise assez longue s'annule, se garde ou s'envoie`() {
        val taps = show(recordedFor(2.0))

        compose.onNodeWithContentDescription("Cancel recording").performClick()
        compose.onNodeWithContentDescription("Stop and add to attachments").performClick()
        compose.onNodeWithContentDescription("Send voice message").performClick()

        assertThat(taps.said).containsExactly("cancel", "keep", "send").inOrder()
    }

    @Test
    fun `une prise trop courte ne se garde ni ne s'envoie, mais s'annule`() {
        val taps = show(recordedFor(0.2))

        compose.onNodeWithContentDescription("Stop and add to attachments").performClick()
        compose.onNodeWithContentDescription("Send voice message").performClick()
        compose.onNodeWithContentDescription("Cancel recording").performClick()

        assertThat(taps.said).containsExactly("cancel")
    }

    @Test
    fun `sous le plafond, la plaque annonce les dernieres secondes`() {
        show(recordedFor(67.2), CaptureLimits.VOICE_RECORDING_MAX_SECONDS)

        compose.onNodeWithText("1:07").assertIsDisplayed()
        compose.onNodeWithText("8 s left").assertIsDisplayed()
    }
}
