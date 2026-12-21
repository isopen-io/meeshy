package me.meeshy.ui.component.audio

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.click
import androidx.compose.ui.test.centerLeft
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.media.AudioPresentation
import me.meeshy.ui.R
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AudioPlayerShapeSemanticsTest {
    @get:Rule val compose = createComposeRule()
    private val recorded = RecordedActions()

    private fun str(id: Int) = ApplicationProvider.getApplicationContext<android.content.Context>().getString(id)

    private fun show(state: AudioPlayerState) {
        compose.setContent { PlayerUnderTest(state, recorded) }
        compose.waitForIdle()
    }

    @Test
    fun `un fichier dit Fichier audio et son nom en tete, et sa capsule ne garde que sa duree`() {
        show(AudioPlayerState(durationSeconds = 245.0, presentation = AudioPresentation.FILE, title = "Réunion budget.m4a"))
        compose.onNodeWithTag(AUDIO_KIND_HEADER_TITLE_TAG, useUnmergedTree = true).assertTextEquals(str(R.string.audio_player_kind_file))
        compose.onNodeWithTag(AUDIO_KIND_HEADER_DETAIL_TAG, useUnmergedTree = true).assertTextEquals("Réunion budget.m4a")
        compose.onNodeWithTag(AUDIO_FILE_CAPSULE_CLOCK_TAG).assertTextEquals("4:05")
        compose.onAllNodesWithText("Réunion budget.m4a", useUnmergedTree = true).assertCountEquals(1)
    }

    @Test
    fun `en lecture l horodateur du fichier decompte le temps restant`() {
        show(
            AudioPlayerState(
                durationSeconds = 245.0, isPlaying = true, liveFraction = 0.5, liveElapsedSeconds = 125.0,
                presentation = AudioPresentation.FILE, title = "Réunion budget.m4a",
            ),
        )
        compose.onNodeWithTag(AUDIO_FILE_CAPSULE_CLOCK_TAG).assertTextEquals("−2:00")
    }

    @Test
    fun `un fichier sans nom dit sa nature une seule fois, en tete`() {
        show(AudioPlayerState(durationSeconds = 30.0, presentation = AudioPresentation.FILE))
        compose.onNodeWithTag(AUDIO_KIND_HEADER_TITLE_TAG, useUnmergedTree = true).assertTextEquals(str(R.string.audio_player_kind_file))
        compose.onAllNodesWithTag(AUDIO_KIND_HEADER_DETAIL_TAG, useUnmergedTree = true).assertCountEquals(0)
        compose.onAllNodesWithText(str(R.string.audio_player_kind_file), useUnmergedTree = true).assertCountEquals(1)
    }

    @Test
    fun `seul le fichier a une capsule`() {
        var presentation by mutableStateOf(AudioPresentation.VOICE)
        compose.setContent { PlayerUnderTest(AudioPlayerState(durationSeconds = 30.0, presentation = presentation), recorded) }
        listOf(AudioPresentation.VOICE, AudioPresentation.VOICEMAIL, AudioPresentation.TALKIE).forEach {
            presentation = it
            compose.waitForIdle()
            compose.onAllNodesWithTag(AUDIO_FILE_CAPSULE_CLOCK_TAG).assertCountEquals(0)
        }
        presentation = AudioPresentation.FILE
        compose.waitForIdle()
        compose.onAllNodesWithTag(AUDIO_FILE_CAPSULE_CLOCK_TAG).assertCountEquals(1)
    }

    @Test
    fun `la capsule reste scrubbable sous son titre`() {
        show(AudioPlayerState(durationSeconds = 245.0, presentation = AudioPresentation.FILE, title = "Réunion budget.m4a"))
        compose.onNodeWithContentDescription(str(R.string.audio_player_waveform)).performTouchInput { click(centerLeft) }
        assertThat(recorded.seeks).isNotEmpty()
    }

    @Test
    fun `le talkie garde son titre et sa piste se touche comme l onde`() {
        show(AudioPlayerState(durationSeconds = 12.0, presentation = AudioPresentation.TALKIE, samples = List(50) { 0.6f }))
        compose.onAllNodesWithText(str(R.string.audio_player_kind_talkie)).assertCountEquals(1)
        compose.onNodeWithContentDescription(str(R.string.audio_player_waveform)).performTouchInput { click(centerLeft) }
        assertThat(recorded.seeks).isNotEmpty()
    }

    private fun talkie(playing: Boolean = false) = AudioPlayerState(
        durationSeconds = 12.0,
        presentation = AudioPresentation.TALKIE,
        samples = List(50) { 0.6f },
        isPlaying = playing,
        liveFraction = if (playing) 5.0 / 12.0 else 0.0,
        liveElapsedSeconds = if (playing) 5.0 else 0.0,
    )

    @Test
    fun `au repos la note talkie ne porte que sa duree totale, comme iOS`() {
        show(talkie())
        compose.onAllNodesWithText("-0:12").assertCountEquals(0)
        compose.onAllNodesWithText("0:12").assertCountEquals(1)
    }

    @Test
    fun `en lecture le decompte du talkie descend, sa duree totale reste`() {
        show(talkie(playing = true))
        compose.onAllNodesWithText("-0:07").assertCountEquals(1)
        compose.onAllNodesWithText("0:12").assertCountEquals(1)
        compose.onAllNodesWithText("0:05").assertCountEquals(0)
    }

    @Test
    fun `la note talkie ne porte aucune puce de vitesse`() {
        show(talkie())
        compose.onAllNodesWithText("1×", substring = true).assertCountEquals(0)
        compose.onAllNodes(androidx.compose.ui.test.hasContentDescription(str(R.string.media_audio_speed_cycle).substringBefore('%').trim(), substring = true))
            .assertCountEquals(0)
    }
}
