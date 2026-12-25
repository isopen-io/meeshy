package me.meeshy.app.kernel

import android.media.AudioAttributes
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowMediaPlayer

/** Audit de #23873 : téléphone verrouillé, le Kernel se tait et n'a plus aucun clair, sans attendre le retour à l'écran. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class KernelViewerOffScreenTest {

    @get:Rule
    val compose = createComposeRule()

    private class Screen : LifecycleOwner {
        override val lifecycle = LifecycleRegistry(this).apply { currentState = Lifecycle.State.RESUMED }

        fun goes(event: Lifecycle.Event) = lifecycle.handleLifecycleEvent(event)
    }

    @After
    fun tearDown() = ShadowMediaPlayer.setCreateListener(null)

    @Test
    fun `leaving the screen wipes the bytes at once, coming back reads them again`() {
        val screen = compose.runOnUiThread { Screen() }
        val reads = mutableListOf<ByteArray>()
        compose.setContent {
            MeeshyTheme {
                CompositionLocalProvider(LocalLifecycleOwner provides screen) {
                    KernelViewer("k1", "note.txt", "text/plain", onClose = {}, onSend = {}, read = {
                        "bonjour".encodeToByteArray().also(reads::add)
                    })
                }
            }
        }
        compose.waitUntil(5_000) { compose.onAllNodesWithText("bonjour").fetchSemanticsNodes().isNotEmpty() }

        compose.runOnUiThread {
            screen.goes(Lifecycle.Event.ON_STOP)
            assertThat(reads.single().all { it == 0.toByte() }).isTrue()
            screen.goes(Lifecycle.Event.ON_START)
        }

        // L'état écrit hors composition n'atteint le recomposeur qu'au repos du fil principal : `waitUntil` seul ne l'y laisse jamais.
        compose.waitUntil(5_000) {
            compose.waitForIdle()
            reads.size == 2
        }
        compose.waitUntil(5_000) { compose.onAllNodesWithText("bonjour").fetchSemanticsNodes().isNotEmpty() }
        assertThat(reads.last().decodeToString()).isEqualTo("bonjour")
    }

    @Test
    fun `leaving the screen forgets the text it showed, without waiting to come back`() {
        val screen = compose.runOnUiThread { Screen() }
        compose.setContent {
            MeeshyTheme {
                CompositionLocalProvider(LocalLifecycleOwner provides screen) {
                    KernelViewer("k1", "note.txt", "text/plain", onClose = {}, onSend = {}, read = { "bonjour".encodeToByteArray() })
                }
            }
        }
        compose.waitUntil(5_000) { compose.onAllNodesWithText("bonjour").fetchSemanticsNodes().isNotEmpty() }

        compose.runOnUiThread { screen.goes(Lifecycle.Event.ON_STOP) }

        compose.waitUntil(5_000) { compose.onAllNodesWithText("bonjour").fetchSemanticsNodes().isEmpty() }
    }

    @Test
    fun `leaving the screen releases the player at once`() {
        val screen = compose.runOnUiThread { Screen() }
        val players = mutableListOf<ShadowMediaPlayer>()
        ShadowMediaPlayer.setCreateListener { _, shadow -> players += shadow }
        compose.setContent {
            MeeshyTheme {
                CompositionLocalProvider(LocalLifecycleOwner provides screen) { Box { KernelMemoryMedia(byteArrayOf(1, 2, 3), isVideo = false) } }
            }
        }
        compose.waitForIdle()

        compose.runOnUiThread {
            screen.goes(Lifecycle.Event.ON_STOP)
            assertThat(players.single().state).isEqualTo(ShadowMediaPlayer.State.END)
        }
    }

    @Test
    fun `no recorder nor other app captures the sound`() {
        assertThat(kernelSoundAttributes().allowedCapturePolicy).isEqualTo(AudioAttributes.ALLOW_CAPTURE_BY_NONE)
    }
}
