package me.meeshy.ui.component.recording

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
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
import java.io.File
import me.meeshy.sdk.model.composer.ComposerVoiceBandLaw
import me.meeshy.sdk.model.composer.RecordingGestureTrack
import me.meeshy.sdk.model.media.CaptureLimits
import me.meeshy.sdk.model.waveform.VoiceRecordingSession
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.VoiceSpectrumPalette
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * La bande d'une prise vocale et la capsule du maintien (section I de `barre-de-saisie-une-ligne`, iOS `ComposerVoiceBand`
 * et `ComposerHoldCapsule` ; Android #24433). Elles remplacent la plaque « × · ■ · Envoyer » (I10).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ComposerVoiceBandTest {

    @get:Rule
    val compose = createComposeRule()

    private fun recordedFor(seconds: Double) = VoiceRecordingSession.idle().start().tick(seconds)

    private fun band(
        session: VoiceRecordingSession,
        mark: ComposerVoiceBandLaw.Mark = ComposerVoiceBandLaw.Mark.STOP,
        limitSeconds: Double? = null,
    ): MutableList<String> {
        val said = mutableListOf<String>()
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                ComposerVoiceBand(
                    session = session,
                    mark = mark,
                    onStop = { said += "stop" },
                    limitSeconds = limitSeconds,
                )
            }
        }
        compose.waitForIdle()
        return said
    }

    @Test
    fun `I1 la bande porte le compteur par-dessus son spectre, a la hauteur d'une cible tactile`() {
        band(recordedFor(2.4))

        compose.onNodeWithText("0:02").assertIsDisplayed()
        compose.onNodeWithTag(COMPOSER_VOICE_BAND_TAG).assertHeightIsEqualTo(ComposerVoiceBandLaw.HEIGHT_DP.dp)
        compose.onNodeWithContentDescription("Recording in progress").assertExists()
    }

    @Test
    fun `I1 tant que le doigt tient le micro, le compteur porte le point rouge et aucun carre`() {
        band(recordedFor(2.0), mark = ComposerVoiceBandLaw.Mark.DOT)

        compose.onNodeWithContentDescription("Stop and attach the voice message").assertDoesNotExist()
    }

    /** iOS `.meeshyMotion(.rise, value: mark)` : la marque qui change est le seul signal du passage en mains libres. */
    @Test
    fun `au verrou, le carre prend la place du point rouge par un fondu, jamais d'un coup`() {
        var mark by mutableStateOf(ComposerVoiceBandLaw.Mark.DOT)
        compose.setContent {
            MeeshyTheme(darkTheme = false) { ComposerVoiceBand(session = recordedFor(2.0), mark = mark, onStop = {}) }
        }
        compose.waitForIdle()
        compose.mainClock.autoAdvance = false

        mark = ComposerVoiceBandLaw.Mark.STOP
        Snapshot.sendApplyNotifications()
        compose.mainClock.advanceTimeByFrame()
        compose.mainClock.advanceTimeByFrame()

        compose.onNodeWithTag(COMPOSER_RECORDING_DOT_TAG).assertExists()
        compose.onNodeWithContentDescription("Stop and attach the voice message").assertExists()

        compose.mainClock.autoAdvance = true
        compose.waitForIdle()

        compose.onNodeWithTag(COMPOSER_RECORDING_DOT_TAG).assertDoesNotExist()
        compose.onNodeWithContentDescription("Stop and attach the voice message").assertIsDisplayed()
    }

    @Test
    fun `I7 mains libres, le carre arrete et joint l'audio, sur une cible de 44 dp`() {
        val said = band(recordedFor(2.0))

        compose.onNodeWithContentDescription("Stop and attach the voice message")
            .assertWidthIsAtLeast(44.dp)
            .performClick()

        assertThat(said).containsExactly("stop")
    }

    @Test
    fun `I11 sous la duree minimale le carre ne joint rien`() {
        val said = band(recordedFor(0.2))

        compose.onNodeWithContentDescription("Stop and attach the voice message").performClick()

        assertThat(said).isEmpty()
    }

    @Test
    fun `sous le plafond, la bande annonce les dernieres secondes`() {
        band(recordedFor(67.2), limitSeconds = CaptureLimits.VOICE_RECORDING_MAX_SECONDS)

        compose.onNodeWithText("1:07").assertIsDisplayed()
        compose.onNodeWithText("8 s left").assertIsDisplayed()
    }

    @Test
    fun `#26781 sous le plafond, l'anneau du temps qui reste entoure le carre, qui se touche toujours`() {
        val said = band(recordedFor(37.5), limitSeconds = CaptureLimits.VOICE_RECORDING_MAX_SECONDS)

        compose.onNodeWithTag(COMPOSER_COUNTDOWN_RING_TAG).assertExists()
        compose.onNodeWithContentDescription("Stop and attach the voice message").performClick()

        assertThat(said).containsExactly("stop")
    }

    @Test
    fun `#26781 sans plafond, aucun anneau`() {
        band(recordedFor(37.5))

        compose.onNodeWithTag(COMPOSER_COUNTDOWN_RING_TAG).assertDoesNotExist()
    }

    @Test
    fun `#26781 la plaque du maintien porte l'anneau autour du point rouge`() {
        plate(recordedFor(37.5), limitSeconds = CaptureLimits.VOICE_RECORDING_MAX_SECONDS)

        compose.onNodeWithTag(COMPOSER_COUNTDOWN_RING_TAG).assertExists()
        compose.onNodeWithTag(COMPOSER_RECORDING_DOT_TAG).assertExists()
        compose.onNodeWithContentDescription("Stop and attach the voice message").assertDoesNotExist()
    }

    private fun plate(session: VoiceRecordingSession, limitSeconds: Double? = null) {
        val hold = RecordingGestureTrack().press(startX = 300f, rowStart = 0f, rowEnd = 400f).track
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                ComposerHoldCapsule(hold = hold, session = session, accentColor = Color.Blue, limitSeconds = limitSeconds)
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `I1 la plaque du maintien dit vers le haut pour garder et glisser pour annuler`() {
        plate(recordedFor(2.0))

        compose.onNodeWithTag(COMPOSER_HOLD_CAPSULE_TAG).assertExists()
        compose.onNodeWithContentDescription("Slide up to keep").assertExists()
        compose.onNodeWithContentDescription("Slide to cancel").assertExists()
    }

    @Test
    fun `#24717 la plaque porte elle-meme le spectre et le compteur, avec le point rouge et sans carre`() {
        plate(recordedFor(2.4))

        compose.onNodeWithText("0:02").assertIsDisplayed()
        compose.onNodeWithContentDescription("Recording in progress").assertExists()
        compose.onNodeWithContentDescription("Stop and attach the voice message").assertDoesNotExist()
    }

    @Test
    fun `#24717 le spectre est peint du grave a l'aigu, de la palette du talkie, jamais recopiee`() {
        assertThat(VoiceSpectrumPalette.lowToHigh)
            .containsExactly(MeeshyPalette.Orange500, MeeshyPalette.Amber500, MeeshyPalette.Info, MeeshyPalette.Blue500)
            .inOrder()
        val talkie = sdkUiSource("component/talkie/TalkieSpectrumField.kt")
        assertThat(talkie).doesNotContain("MeeshyPalette.Orange500, MeeshyPalette.Amber500")
        assertThat(talkie).contains("VoiceSpectrumPalette.lowToHigh")
    }

    private fun sdkUiSource(relative: String): String =
        generateSequence(File("").absoluteFile) { it.parentFile }
            .flatMap { sequenceOf(File(it, "src/main/kotlin/me/meeshy/ui/$relative"), File(it, "sdk-ui/src/main/kotlin/me/meeshy/ui/$relative")) }
            .first { it.isFile }
            .readText()
}
