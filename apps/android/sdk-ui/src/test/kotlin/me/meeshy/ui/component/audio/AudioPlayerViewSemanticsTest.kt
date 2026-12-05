package me.meeshy.ui.component.audio

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHasNoClickAction
import androidx.compose.ui.test.assertTouchHeightIsEqualTo
import androidx.compose.ui.test.assertTouchWidthIsEqualTo
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.AudioPlayerChrome
import me.meeshy.sdk.model.media.AudioAvailability
import me.meeshy.sdk.model.media.MediaPlayerContext
import me.meeshy.sdk.model.waveform.AudioProgressRing
import me.meeshy.ui.R
import androidx.compose.ui.test.onRoot
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AudioPlayerViewSemanticsTest {
    @get:Rule val compose = createComposeRule()
    private val recorded = RecordedActions()

    private fun str(id: Int, vararg args: Any) =
        ApplicationProvider.getApplicationContext<android.content.Context>().getString(id, *args)

    /** En pause au milieu : la lecture est vive, son pourcentage s'écrit (iOS `shownPercent`). */
    private val paused = AudioPlayerState(durationSeconds = 30.0, liveFraction = 0.5, liveElapsedSeconds = 15.0)

    private fun show(state: AudioPlayerState) {
        compose.setContent { PlayerUnderTest(state, recorded) }
        compose.waitForIdle()
    }

    @Test
    fun `le bouton annonce Lire l audio et sa cible mesure au moins 48 dp`() {
        show(AudioPlayerState(durationSeconds = 30.0))
        compose.onNodeWithContentDescription(str(R.string.media_audio_play))
            .assertTouchWidthIsEqualTo(48.dp).assertTouchHeightIsEqualTo(48.dp).performClick()
        assertThat(recorded.fullscreens).isEqualTo(0)
        assertThat(recorded.plays).isEqualTo(1)
    }

    @Test
    fun `en lecture le bouton annonce Mettre en pause`() {
        show(AudioPlayerState(durationSeconds = 30.0, isPlaying = true, liveFraction = 0.1, liveElapsedSeconds = 3.0))
        compose.onNodeWithContentDescription(str(R.string.media_pauseAudio)).performClick()
        assertThat(recorded.plays).isEqualTo(1)
    }

    @Test
    fun `l onde annonce la progression consommee au repos`() {
        show(AudioPlayerState(durationSeconds = 30.0, restingFraction = 0.42))
        val node = compose.onNodeWithContentDescription(str(R.string.audio_player_waveform)).fetchSemanticsNode()
        assertThat(node.config.getOrNull(SemanticsProperties.StateDescription)).isEqualTo("42 %")
        assertThat(node.config.getOrNull(SemanticsProperties.ProgressBarRangeInfo)?.current).isWithin(1e-4f).of(0.42f)
    }

    @Test
    fun `le pourcentage pose a midi sur l anneau ouvre le plein ecran avec son libelle`() {
        show(paused)
        compose.onNodeWithContentDescription(str(R.string.media_audio_open_fullscreen, 50))
            .assertWidthIsAtLeast(AudioProgressRing.LABEL_MIN_WIDTH_DP.dp).performClick()
        assertThat(recorded.fullscreens).isEqualTo(1)
    }

    @Test
    fun `le pourcentage se lit sous le bouton hors de l anneau et jamais deux fois`() {
        show(paused)
        val label = compose.onNodeWithTag(AUDIO_PROGRESS_RING_LABEL_TAG).fetchSemanticsNode().boundsInRoot
        val button = compose.onNodeWithContentDescription(str(R.string.media_audio_play)).fetchSemanticsNode().boundsInRoot
        assertThat(label.top).isAtLeast(button.bottom)
        assertThat(label.center.x).isWithin(1f).of(button.center.x)
        compose.onAllNodesWithTag(AUDIO_PROGRESS_RING_LABEL_TAG).assertCountEquals(1)
    }

    @Test
    fun `le disque reste centre sur l onde quand le pourcentage allonge la rangee`() {
        show(AudioPlayerState(durationSeconds = 30.0, restingFraction = 0.5))
        val button = compose.onNodeWithContentDescription(str(R.string.media_audio_play)).fetchSemanticsNode().boundsInRoot
        val track = compose.onNodeWithContentDescription(str(R.string.audio_player_waveform)).fetchSemanticsNode().boundsInRoot
        assertThat(track.center.y).isWithin(2f).of(button.center.y)
    }

    @Test
    fun `sans plein ecran le pourcentage reste lisible mais ne se touche pas`() {
        compose.setContent {
            AudioPlayerView(
                state = paused,
                context = MediaPlayerContext.FEED_POST,
                accent = Color(0xFF6366F1),
                actions = recorded.actions(withFullscreen = false),
            )
        }
        compose.waitForIdle()
        compose.onNodeWithTag(AUDIO_PROGRESS_RING_LABEL_TAG).assertHasNoClickAction()
    }

    @Test
    fun `une rangee minimale garde l anneau et l acces au plein ecran`() {
        compose.setContent {
            AudioPlayerView(
                state = paused,
                context = MediaPlayerContext.MESSAGE_BUBBLE,
                accent = Color(0xFF6366F1),
                actions = recorded.actions(),
                chrome = AudioPlayerChrome.FlatMinimal,
            )
        }
        compose.waitForIdle()
        compose.onNodeWithContentDescription(str(R.string.media_audio_open_fullscreen, 50)).performClick()
        assertThat(recorded.fullscreens).isEqualTo(1)
    }

    @Test
    fun `dans un message le lecteur n a pas de cadre a lui et ne s indente pas`() {
        compose.setContent {
            AudioPlayerView(
                state = AudioPlayerState(durationSeconds = 30.0, restingFraction = 0.5),
                context = MediaPlayerContext.MESSAGE_BUBBLE,
                accent = Color(0xFF6366F1),
                actions = recorded.actions(),
                chrome = AudioPlayerChrome.Card,
            )
        }
        compose.waitForIdle()
        val root = compose.onRoot().fetchSemanticsNode().boundsInRoot
        val button = compose.onNodeWithContentDescription(str(R.string.media_audio_play)).fetchSemanticsNode().boundsInRoot
        val outsetPx = with(compose.density) { (AudioProgressRing.OUTSET_DP + 1f).dp.toPx() }
        assertThat(button.left - root.left).isAtMost(outsetPx)
    }

    @Test
    fun `un telechargement qui compte ecrit son pourcentage de transfert sous l anneau`() {
        show(AudioPlayerState(durationSeconds = 30.0, restingFraction = 0.9, availability = AudioAvailability.Downloading(progress = 0.4)))
        compose.onNodeWithTag(AUDIO_PROGRESS_RING_LABEL_TAG).assertExists()
        compose.onNodeWithContentDescription(str(R.string.media_audio_open_fullscreen, 40)).assertExists()
    }

    @Test
    fun `un telechargement encore muet n ecrit aucun pourcentage`() {
        show(AudioPlayerState(durationSeconds = 30.0, availability = AudioAvailability.Downloading(progress = 0.0)))
        compose.onAllNodesWithTag(AUDIO_PROGRESS_RING_LABEL_TAG).assertCountEquals(0)
    }

    @Test
    fun `la puce vitesse cycle et annonce la vitesse`() {
        show(AudioPlayerState(durationSeconds = 30.0))
        compose.onNodeWithContentDescription(str(R.string.media_audio_speed_cycle, "1×")).performClick()
        assertThat(recorded.cycles).isEqualTo(1)
    }

    @Test
    fun `un vocal a telecharger au repos n ecrit aucun pourcentage`() {
        show(AudioPlayerState(durationSeconds = 30.0, restingFraction = 0.5, availability = me.meeshy.sdk.model.media.AudioAvailability.NeedsDownload))
        compose.onAllNodesWithTag(AUDIO_PROGRESS_RING_LABEL_TAG).assertCountEquals(0)
    }

    @Test
    fun `une note ecoutee jusqu au bout n ecrit aucun pourcentage mais garde sa place`() {
        show(AudioPlayerState(durationSeconds = 30.0, restingFraction = 1.0))
        compose.onAllNodesWithTag(AUDIO_PROGRESS_RING_LABEL_TAG).assertCountEquals(0)
        val button = compose.onNodeWithContentDescription(str(R.string.media_audio_play)).fetchSemanticsNode().boundsInRoot
        val root = compose.onRoot().fetchSemanticsNode().boundsInRoot
        val reserve = with(compose.density) { AudioProgressRing.BELOW_DISC_DEPTH_DP.dp.toPx() }
        assertThat(root.bottom - button.bottom).isAtLeast(reserve - 1f)
    }

    @Test
    fun `au repos l onde ne porte qu un compteur, la duree totale`() {
        show(AudioPlayerState(durationSeconds = 7.0))
        compose.onAllNodesWithText("0:07").assertCountEquals(1)
        compose.onAllNodesWithText("0:00").assertCountEquals(0)
    }

    @Test
    fun `en lecture le compteur de l onde decompte et ne dit jamais le temps lu`() {
        show(AudioPlayerState(durationSeconds = 7.0, isPlaying = true, liveFraction = 4.0 / 7.0, liveElapsedSeconds = 4.0))
        compose.onAllNodesWithText("0:03").assertCountEquals(1)
        compose.onAllNodesWithText("0:04").assertCountEquals(0)
        compose.onAllNodesWithText("0:07").assertCountEquals(0)
    }

    @Test
    fun `la messagerie porte le meme compteur unique que le vocal`() {
        show(AudioPlayerState(durationSeconds = 4.0, presentation = me.meeshy.sdk.model.media.AudioPresentation.VOICEMAIL))
        compose.onAllNodesWithText("0:04").assertCountEquals(1)
        compose.onAllNodesWithText("0:00").assertCountEquals(0)
    }
}
