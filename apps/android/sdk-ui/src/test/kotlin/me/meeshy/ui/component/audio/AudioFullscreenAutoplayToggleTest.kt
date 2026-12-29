package me.meeshy.ui.component.audio

import android.content.Context
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import me.meeshy.sdk.model.playback.AudioPlaybackState
import me.meeshy.ui.R
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * « Lecture automatique » dans le plein écran audio (#26782) : l'interrupteur dit le choix de l'hôte et le change, il ne
 * s'offre que si un autre vocal existe, et le plein écran tient la fin de piste le temps qu'il est ouvert.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AudioFullscreenAutoplayToggleTest {

    @get:Rule
    val compose = createComposeRule()

    private class AutoplayPlayer(val fake: FakeAudioFullscreenPlayer = FakeAudioFullscreenPlayer()) : AudioFullscreenPlayer by fake {
        val choice = MutableStateFlow(false)
        val holds = mutableListOf<Boolean>()
        var stopped = false
        override val autoplay: StateFlow<Boolean> = choice
        override fun setAutoplay(on: Boolean) { choice.value = on }
        override fun decideTrackEnd(held: Boolean) { holds += held }
        override fun needsRestart(attachmentId: String): Boolean = stopped
    }

    private val both = listOf(audioSource("a", 1_000L), audioSource("b", 2_000L))

    private fun label(id: Int): String = ApplicationProvider.getApplicationContext<Context>().getString(id)

    private fun show(player: AutoplayPlayer, sources: List<AudioFullscreenSource>, opened: MutableState<Boolean> = mutableStateOf(true)) {
        compose.mainClock.autoAdvance = false
        compose.setContent {
            if (opened.value) {
                MeeshyTheme { AudioFullscreenScreen(sources, startAttachmentId = "a", player = player, accent = Color.Magenta, onDismiss = {}) }
            }
        }
        elapse(100)
    }

    private fun elapse(millis: Long) {
        val until = compose.mainClock.currentTime + millis
        while (compose.mainClock.currentTime < until) compose.mainClock.advanceTimeByFrame()
    }

    @Test
    fun `l interrupteur est eteint par defaut, et le toucher retient le choix`() {
        val player = AutoplayPlayer()
        show(player, both)
        val toggle = compose.onNodeWithContentDescription(label(R.string.audio_fullscreen_autoplay))
        toggle.assertIsOff()

        toggle.performClick()
        elapse(100)

        assertThat(player.choice.value).isTrue()
        toggle.assertIsOn()
    }

    @Test
    fun `un seul vocal, aucun interrupteur`() {
        show(AutoplayPlayer(), both.take(1))

        compose.onNodeWithContentDescription(label(R.string.audio_fullscreen_autoplay)).assertDoesNotExist()
    }

    @Test
    fun `le plein ecran tient la fin de piste tant qu il est ouvert, et la rend au fil en se fermant`() {
        val player = AutoplayPlayer()
        val opened = mutableStateOf(true)
        show(player, both, opened)
        assertThat(player.holds).containsExactly(true)

        compose.runOnUiThread { opened.value = false }
        elapse(100)

        assertThat(player.holds).containsExactly(true, false).inOrder()
    }

    @Test
    fun `un vocal arrete a sa fin se relance au toucher Lire`() {
        val player = AutoplayPlayer()
        show(player, both)
        player.stopped = true
        player.fake.mutablePlayback.value = AudioPlaybackState(attachmentId = "a", isPlaying = false, durationMs = 10_000L)
        elapse(400)

        compose.onNodeWithContentDescription(label(R.string.media_playAudio)).performClick()
        elapse(100)

        assertThat(player.fake.starts).containsExactly("a", "a")
        assertThat(player.fake.toggles).isEqualTo(0)
    }
}
