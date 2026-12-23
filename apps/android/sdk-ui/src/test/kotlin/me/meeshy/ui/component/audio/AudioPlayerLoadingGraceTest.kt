package me.meeshy.ui.component.audio

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.R
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #25952 — l'attente ne se montre qu'une fois qu'elle en est une : rien sous 300 ms, la roue au-delà. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AudioPlayerLoadingGraceTest {
    @get:Rule val compose = createComposeRule()

    private var state by mutableStateOf(AudioPlayerState(durationSeconds = 10.0))
    private val busy = ApplicationProvider.getApplicationContext<android.content.Context>().getString(R.string.kit_progress_ring_busy)

    private fun spins() = compose.onAllNodes(SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, busy)).fetchSemanticsNodes().isNotEmpty()

    /** Horloge figée, rien ne relaie l'écriture d'un état à la composition : on l'annonce. */
    private fun become(next: AudioPlayerState) = compose.runOnUiThread {
        state = next
        Snapshot.sendApplyNotifications()
    }

    private fun load() {
        compose.mainClock.autoAdvance = false
        become(state.copy(isLoading = true))
        compose.mainClock.advanceTimeByFrame()
    }

    private fun bubble() = compose.setContent { PlayerUnderTest(state, RecordedActions()) }

    private fun fullscreen() = compose.setContent {
        AudioFullscreenPlayButton(isPlaying = state.isPlaying, isLoading = state.isLoading, accent = Color.Blue, onClick = {})
    }

    private fun staysQuietThenSpins() {
        load()
        compose.mainClock.advanceTimeBy(200)
        assertThat(spins()).isFalse()
        compose.mainClock.advanceTimeBy(200)
        assertThat(spins()).isTrue()
    }

    @Test
    fun `la bulle ne montre la roue qu'apres 300 ms d'attente`() {
        bubble()
        staysQuietThenSpins()
    }

    @Test
    fun `le plein ecran ne montre la roue qu'apres 300 ms d'attente`() {
        fullscreen()
        staysQuietThenSpins()
    }

    @Test
    fun `un vocal en cache passe a la lecture sans roue`() {
        bubble()
        load()
        compose.mainClock.advanceTimeBy(100)
        become(state.copy(isLoading = false, isPlaying = true))
        compose.mainClock.advanceTimeBy(1_000)
        assertThat(spins()).isFalse()
    }

    @Test
    fun `chaque chargement a sa propre grace`() {
        bubble()
        staysQuietThenSpins()
        become(state.copy(isLoading = false))
        compose.mainClock.advanceTimeByFrame()
        become(state.copy(isLoading = true))
        compose.mainClock.advanceTimeBy(100)
        assertThat(spins()).isFalse()
    }
}
