package me.meeshy.sdk.model.media

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.fullscreen.AudioFullscreenSpeed
import org.junit.Test

class PlaybackSpeedWidestLabelTest {
    @Test fun `la pastille se dimensionne sur le libelle le plus long de sa grille`() {
        assertThat(PlaybackSpeed.widestLabel()).isEqualTo("1.25×")
        assertThat(PlaybackSpeed.widestLabel(AudioFullscreenSpeed.steps)).isEqualTo("1.25×")
        assertThat(PlaybackSpeed.widestLabel(listOf(PlaybackSpeed.X1_0, PlaybackSpeed.X2_0))).isEqualTo("1×")
    }

    @Test fun `une grille vide ne reserve rien`() {
        assertThat(PlaybackSpeed.widestLabel(emptyList())).isEmpty()
    }
}
