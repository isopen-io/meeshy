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
import me.meeshy.ui.component.kernel.LocalKernelKeep
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Relecture de la PR #24615 (#24445) : le plein écran d'une photo porte « Ajouter au Kernel » dans son menu ⋯, juste
 * après Enregistrer, comme iOS (`KernelKeepMenuEntry`) ; le toucher remet la page à la garde et referme la visionneuse,
 * sous laquelle la feuille se présente. Une page retenue (vue unique, flou) n'a pas de menu, donc pas de verbe ; une photo
 * chiffrée ouverte ici n'a que lui (#24618).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w360dp-h800dp-xhdpi")
class MeeshyImageViewerKernelKeepTest {

    @get:Rule
    val compose = createComposeRule()

    private var closed = 0

    private class RecordingKeep(available: Boolean, preparing: Boolean = false) : KernelKeeping {
        override val isAvailable: StateFlow<Boolean> = MutableStateFlow(available).asStateFlow()
        override val isPreparing: StateFlow<Boolean> = MutableStateFlow(preparing).asStateFlow()
        val kept = mutableListOf<KernelKeepRequest>()
        override fun keep(requests: List<KernelKeepRequest>) { kept += requests }
    }

    private val beach = KernelKeepRequest("https://cdn.meeshy.me/beach.jpg", KernelKeepSource.CONVERSATION, mimeType = "image/jpeg")

    private fun show(keep: KernelKeeping, exportable: List<Boolean> = emptyList(), keepable: List<Boolean> = exportable) {
        compose.setContent {
            CompositionLocalProvider(LocalKernelKeep provides keep) {
                MeeshyImageViewer(
                    imageUrls = listOf("file:///sdcard/beach.jpg"),
                    initialIndex = 0,
                    onDismiss = { closed++ },
                    exportable = exportable,
                    keepable = keepable,
                    onImageSaved = {},
                    actions = WatchOnlyViewerActions { page -> beach.takeIf { page == 0 } },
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
    fun `while another keep is being prepared the verb is not offered, so a tap never closes the viewer for nothing`() {
        val keep = RecordingKeep(available = true, preparing = true)
        show(keep)

        compose.onNodeWithContentDescription("More").performClick()
        compose.onNodeWithText("Add to Kernel").assertDoesNotExist()
        assertThat(keep.kept).isEmpty()
        assertThat(closed).isEqualTo(0)
    }

    @Test
    fun `a page that may not leave has no menu, so nothing to keep`() {
        show(RecordingKeep(available = true), exportable = listOf(false))

        compose.onNodeWithContentDescription("More").assertDoesNotExist()
        compose.onNodeWithText("Add to Kernel").assertDoesNotExist()
    }

    @Test
    fun `a page that may be kept but not leave offers the Kernel alone, never Save nor Share`() {
        val keep = RecordingKeep(available = true)
        show(keep, exportable = listOf(false), keepable = listOf(true))

        compose.onNodeWithContentDescription("More").performClick()
        compose.onNodeWithText("Save").assertDoesNotExist()
        compose.onNodeWithText("Share").assertDoesNotExist()
        compose.onNodeWithText("Add to Kernel").performClick()
        compose.waitForIdle()

        assertThat(keep.kept).containsExactly(beach)
    }
}
