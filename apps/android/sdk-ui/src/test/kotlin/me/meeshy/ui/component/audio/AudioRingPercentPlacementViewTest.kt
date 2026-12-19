package me.meeshy.ui.component.audio

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.waveform.AudioProgressRing
import me.meeshy.sdk.model.waveform.AudioRingPercentPlacement
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** La place du pourcentage d'un anneau, dite par [AudioRingPercentPlacement] (#21856, iOS hôte par hôte). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AudioRingPercentPlacementViewTest {
    @get:Rule val compose = createComposeRule()

    private fun show(placement: AudioRingPercentPlacement) {
        compose.setContent {
            AudioProgressRingFrame(
                fraction = { 0.4 },
                discDiameter = 40.dp,
                accent = Color.Magenta,
                ink = Color.Black,
                isLive = true,
                modifier = Modifier.testTag(FRAME),
                percentPlacement = placement,
            ) { Box(Modifier.size(40.dp)) }
        }
        compose.waitForIdle()
    }

    @Test
    fun `sans place, l anneau n ecrit aucun pourcentage`() {
        show(AudioRingPercentPlacement.NONE)
        compose.onAllNodesWithTag(AUDIO_PROGRESS_RING_LABEL_TAG, useUnmergedTree = true).assertCountEquals(0)
    }

    @Test
    fun `a midi sur le trait, le pourcentage tient dans le cadre de l anneau, centre sur son haut`() {
        show(AudioRingPercentPlacement.ON_STROKE)
        val frame = compose.onNodeWithTag(FRAME).getBoundsInRoot()
        val label = compose.onNodeWithTag(AUDIO_PROGRESS_RING_LABEL_TAG, useUnmergedTree = true).getBoundsInRoot()
        assertThat(frame.bottom - frame.top).isEqualTo(AudioProgressRing.diameterDp(40f).dp)
        assertThat(label.top).isAtLeast(frame.top)
        assertThat(label.top).isLessThan(frame.top + 4.dp)
    }

    private companion object {
        const val FRAME = "ring-frame"
    }
}
