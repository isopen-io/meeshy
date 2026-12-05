package me.meeshy.app.feed

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.playback.AudioPlaybackState
import me.meeshy.ui.component.audio.AudioPlayerActions
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Le son d'un commentaire se lit dans le lecteur des messages, sur le moteur partagé (#21856, iOS `CommentMediaView` →
 * `CoordinatedAudioPlayer` → `AudioPlayerView(.feedPost)`) : anneau, pourcentage sous l'anneau, onde, vitesse.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CommentAudioPlayerTest {
    @get:Rule val compose = createComposeRule()

    private val voice = CommentMediaPreview(id = "a1", thumbnailUrl = null, isVideo = false, url = "https://x/a1.m4a", durationMillis = 12_000, isAudio = true)

    @Test
    fun `hors du moteur, le commentaire montre sa duree declaree au repos`() {
        val state = CommentAudioPlayback.playerState(voice, AudioPlaybackState(attachmentId = "autre", isPlaying = true))
        assertThat(state.isPlaying).isFalse()
        assertThat(state.durationSeconds).isWithin(1e-9).of(12.0)
    }

    @Test
    fun `charge dans le moteur, il en lit la lecture et la position`() {
        val engine = AudioPlaybackState(attachmentId = "a1", isPlaying = true, currentTimeMs = 3_000, durationMs = 12_000)
        val state = CommentAudioPlayback.playerState(voice, engine)
        assertThat(state.isPlaying).isTrue()
        assertThat(state.liveFraction).isWithin(1e-9).of(0.25)
        assertThat(state.liveElapsedSeconds).isWithin(1e-9).of(3.0)
    }

    @Test
    fun `le lecteur du commentaire est celui des messages et son bouton lance la lecture`() {
        var plays = 0
        compose.setContent {
            CommentAudioPlayerContent(
                state = CommentAudioPlayback.playerState(voice, AudioPlaybackState()),
                accent = Color.Magenta,
                actions = AudioPlayerActions(onPlayPause = { plays += 1 }, onSeek = {}, onCycleSpeed = {}),
            )
        }
        val play = ApplicationProvider.getApplicationContext<android.content.Context>().getString(me.meeshy.ui.R.string.media_audio_play)
        compose.onNodeWithContentDescription(play).performClick()
        assertThat(plays).isEqualTo(1)
    }
}
