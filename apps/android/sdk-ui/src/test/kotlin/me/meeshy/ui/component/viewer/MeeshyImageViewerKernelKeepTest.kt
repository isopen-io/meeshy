package me.meeshy.ui.component.viewer

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.core.kernel.keep.KernelKeepSource
import me.meeshy.core.kernel.keep.KernelKeeping
import me.meeshy.sdk.model.fullscreen.AudioFullscreenOffer
import me.meeshy.ui.component.kernel.LocalKernelKeep
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Relecture de la PR #24615 (#24445) : le plein écran d'une photo porte « Ajouter au Kernel » dans son menu ⋯, juste
 * après Enregistrer, comme iOS (`KernelKeepMenuEntry`) ; le toucher remet la page à la garde et referme la visionneuse,
 * sous laquelle la feuille se présente. Une page retenue (vue unique, flou) n'a pas de menu, donc pas de verbe.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w360dp-h800dp-xhdpi")
class MeeshyImageViewerKernelKeepTest {

    @get:Rule
    val compose = createComposeRule()

    private var closed = 0

    private class KeepingHost(private val requests: Map<Int, KernelKeepRequest>) : ImageViewerActions {
        override fun offer(page: Int) = AudioFullscreenOffer.None
        override fun quickReactions() = emptyList<String>()
        override fun ownReactions(page: Int) = emptySet<String>()
        override fun react(page: Int, emoji: String) = Unit
        override fun reply(page: Int) = Unit
        override fun forward(page: Int) = Unit
        override fun imager(page: Int) = Unit
        override fun kernelKeepRequest(page: Int) = requests[page]
    }

    private class RecordingKeep(available: Boolean) : KernelKeeping {
        override val isAvailable: StateFlow<Boolean> = MutableStateFlow(available).asStateFlow()
        override val isPreparing: StateFlow<Boolean> = MutableStateFlow(false).asStateFlow()
        val kept = mutableListOf<KernelKeepRequest>()
        override fun keep(requests: List<KernelKeepRequest>) { kept += requests }
    }

    private val beach = KernelKeepRequest("https://cdn.meeshy.me/beach.jpg", KernelKeepSource.CONVERSATION, mimeType = "image/jpeg")

    private fun show(keep: KernelKeeping, exportable: List<Boolean> = emptyList()) {
        compose.setContent {
            CompositionLocalProvider(LocalKernelKeep provides keep) {
                MeeshyImageViewer(
                    imageUrls = listOf("file:///sdcard/beach.jpg"),
                    initialIndex = 0,
                    onDismiss = { closed++ },
                    exportable = exportable,
                    actions = KeepingHost(mapOf(0 to beach)),
                )
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `the more menu keeps the photo shown in the Kernel, then closes the viewer`() {
        val keep = RecordingKeep(available = true)
        show(keep)

        compose.onNodeWithContentDescription("More").performClick()
        compose.onNodeWithText("Add to Kernel").performClick()
        compose.waitForIdle()

        assertThat(keep.kept).containsExactly(beach)
        assertThat(closed).isEqualTo(1)
    }

    @Test
    fun `without the Kernel the verb does not exist, never greyed`() {
        show(RecordingKeep(available = false))

        compose.onNodeWithContentDescription("More").performClick()
        compose.onNodeWithText("Add to Kernel").assertDoesNotExist()
    }

    @Test
    fun `a page that may not leave has no menu, so nothing to keep`() {
        show(RecordingKeep(available = true), exportable = listOf(false))

        compose.onNodeWithContentDescription("More").assertDoesNotExist()
        compose.onNodeWithText("Add to Kernel").assertDoesNotExist()
    }
}
