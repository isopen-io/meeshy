package me.meeshy.app.kernel

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import me.meeshy.core.kernel.kept.KernelKeptPiece
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #23873 — la visionneuse dit le nom du fichier, rejoue une lecture manquée, et ne laisse aucun clair derrière elle. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class KernelViewerKindsTest {

    @get:Rule
    val compose = createComposeRule()

    private fun shows(text: String) = compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun `a failed reading names the file and reads again on Try again`() {
        var reads = 0
        compose.setContent {
            MeeshyTheme {
                KernelViewer("k1", "note.txt", "text/plain", onClose = {}, read = {
                    reads += 1
                    if (reads == 1) null else "bonjour".encodeToByteArray()
                })
            }
        }

        compose.waitUntil(5_000) { shows("Can't open this file") }
        assertThat(shows("note.txt")).isTrue()
        compose.onNodeWithText("Try again").performClick()
        compose.waitUntil(5_000) { shows("bonjour") }
        assertThat(reads).isEqualTo(2)
    }

    @Test
    fun `a kept piece this phone cannot hold says the copy is intact, without a retry that would fail again`() {
        val film = KernelKeptPiece(KernelKeptPiece.ORIGINAL, 0, 200L * 1_024 * 1_024, "video/mp4", name = "film.mp4")
        compose.setContent { MeeshyTheme { KernelViewer("k1", film, read = { _, _ -> KernelKeptBytes.TooHeavy }, onClose = {}) } }

        compose.waitUntil(5_000) { shows("This file is too heavy for this phone. It stays intact in your Kernel.") }
        assertThat(shows("film.mp4")).isTrue()
        assertThat(shows("Try again")).isFalse()
    }

    @Test
    fun `a type without a view says so and is never read`() {
        var reads = 0
        compose.setContent {
            MeeshyTheme { KernelViewer("k1", "archive.zip", "application/zip", onClose = {}, read = { reads += 1; null }) }
        }
        compose.waitForIdle()

        assertThat(shows("Preview unavailable for this file type")).isTrue()
        assertThat(reads).isEqualTo(0)
    }

    @Test
    fun `closing the viewer closes the document before wiping its bytes`() {
        val plain = byteArrayOf(1, 2, 3)
        val holder = KernelPlainHolder()
        var atClose = -1
        holder.keep(plain)
        holder.keep(AutoCloseable { atClose = plain[0].toInt() })

        holder.wipe()

        assertThat(atClose).isEqualTo(1)
        assertThat(plain.all { it == 0.toByte() }).isTrue()
        var late = false
        assertThat(holder.keep(AutoCloseable { late = true })).isFalse()
        assertThat(late).isTrue()
    }

    @Test
    fun `the system player reads the bytes from memory and is told where they end`() {
        val source = KernelMemorySource(byteArrayOf(1, 2, 3))
        val buffer = ByteArray(8)

        assertThat(source.size).isEqualTo(3)
        assertThat(source.readAt(1, buffer, 0, 8)).isEqualTo(2)
        assertThat(source.readAt(3, buffer, 0, 8)).isEqualTo(-1)
        assertThat(source.readAt(0, buffer, 0, 0)).isEqualTo(0)
    }
}
