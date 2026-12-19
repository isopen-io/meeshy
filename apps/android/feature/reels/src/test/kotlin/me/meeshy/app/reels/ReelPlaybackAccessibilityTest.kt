package me.meeshy.app.reels

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #22276 — TalkBack met un réel en pause et le relance sans toucher l'écran (iOS `accessibilityAction(playPause)`,
 * `ReelPageView.swift`). L'action dit ce qu'elle fera : « Pause » quand le réel joue, « Lire » quand il est arrêté.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "fr")
class ReelPlaybackAccessibilityTest {

    @get:Rule
    val compose = createComposeRule()

    private fun actionLabels(): List<String> =
        compose.onNodeWithTag(TAG).fetchSemanticsNode().config.getOrElse(SemanticsActions.CustomActions) { emptyList() }.map { it.label }

    private fun perform(label: String) {
        val action = compose.onNodeWithTag(TAG).fetchSemanticsNode().config[SemanticsActions.CustomActions].single { it.label == label }
        compose.runOnUiThread { action.action() }
        compose.waitForIdle()
    }

    @Test
    fun `un reel qui joue offre Pause, qui le met en pause puis offre Lire`() {
        compose.setContent {
            var playing by remember { mutableStateOf(true) }
            Box(Modifier.size(100.dp).testTag(TAG).reelPlaybackAction(isPlaying = playing, enabled = true) { playing = !playing })
        }

        assertThat(actionLabels()).containsExactly("Pause")
        perform("Pause")
        assertThat(actionLabels()).containsExactly("Lire")
    }

    @Test
    fun `un reel sans media lisible n'offre aucune action de lecture`() {
        compose.setContent {
            Box(Modifier.size(100.dp).testTag(TAG).reelPlaybackAction(isPlaying = false, enabled = false) {})
        }

        assertThat(actionLabels()).isEmpty()
    }

    private companion object {
        const val TAG = "reel-media"
    }
}
