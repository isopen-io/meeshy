package me.meeshy.ui.component.kernel

import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.core.kernel.keep.KernelKeeping
import me.meeshy.sdk.model.KernelLinkMark
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #26059 — le verbe garde le lien, et n'existe que si la passerelle garde des liens. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w360dp-h800dp-xhdpi")
class KernelLinkKeepTest {
    @get:Rule
    val compose = createComposeRule()

    private class RecordingKeep(links: Boolean) : KernelKeeping {
        override val isAvailable: StateFlow<Boolean> = MutableStateFlow(true).asStateFlow()
        override val isPreparing: StateFlow<Boolean> = MutableStateFlow(false).asStateFlow()
        val served = MutableStateFlow(links)
        override val servesKept: StateFlow<Boolean> = served.asStateFlow()
        val copied = mutableListOf<KernelKeepRequest>()
        val marked = mutableListOf<KernelLinkMark>()
        override fun keep(requests: List<KernelKeepRequest>) { copied += requests }
        override fun keep(mark: KernelLinkMark) { marked += mark }
    }

    private val post = KernelLinkMark.publication("p1", "POST", "Awa", "Bonjour")!!

    private fun show(mark: KernelLinkMark?, keeping: KernelKeeping) {
        compose.setContent {
            MeeshyTheme {
                CompositionLocalProvider(LocalKernelKeep provides keeping) {
                    rememberKernelLinkKeep(mark)?.let { keep -> TextButton(onClick = keep) { Text("verb") } }
                }
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `a tap keeps the link and copies nothing`() {
        val keeping = RecordingKeep(links = true)
        show(post, keeping)

        compose.onNodeWithText("verb").performClick()
        compose.waitForIdle()
        assertThat(keeping.marked).containsExactly(post)
        assertThat(keeping.copied).isEmpty()
    }

    @Test
    fun `a server that keeps no link offers no verb, then offers it as soon as it says so`() {
        val keeping = RecordingKeep(links = false)
        show(post, keeping)
        compose.onNodeWithText("verb").assertDoesNotExist()

        keeping.served.value = true
        compose.waitForIdle()
        compose.onNodeWithText("verb").assertExists()
    }

    @Test
    fun `nothing to keep offers no verb`() {
        show(null, RecordingKeep(links = true))
        compose.onNodeWithText("verb").assertDoesNotExist()
    }
}
