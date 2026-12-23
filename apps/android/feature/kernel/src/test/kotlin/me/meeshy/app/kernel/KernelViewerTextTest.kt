package me.meeshy.app.kernel

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Un lien gardé depuis une autre app se relit dans le Kernel (#26192), et ses octets s'effacent une fois affichés. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class KernelViewerTextTest {

    @get:Rule
    val compose = createComposeRule()

    @Test
    fun `a kept text is read in the viewer and its bytes are wiped`() {
        val link = "https://meeshy.me/blog"
        val plain = link.encodeToByteArray()
        compose.setContent {
            MeeshyTheme { KernelViewer("k1", "meeshy.me blog.txt", "text/plain", read = { plain }, onClose = {}) }
        }

        compose.waitUntil(5_000) { compose.onAllNodesWithText(link).fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText(link).assertExists()
        assertThat(plain.all { it == 0.toByte() }).isTrue()
    }
}
