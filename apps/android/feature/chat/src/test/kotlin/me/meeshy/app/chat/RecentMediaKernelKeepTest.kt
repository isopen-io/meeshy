package me.meeshy.app.chat

import android.content.Context
import android.net.Uri
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.MutableStateFlow
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.core.kernel.keep.KernelKeepSource
import me.meeshy.core.kernel.keep.KernelKeeping
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.composer.RecentMediaSelection
import me.meeshy.ui.component.kernel.LocalKernelKeep
import me.meeshy.ui.theme.MeeshyTheme
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** La barre de sélection du panneau d'ajout garde toute la sélection dans le Kernel, lue sur l'appareil (#24617, G5). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp")
class RecentMediaKernelKeepTest {

    @get:Rule
    val compose = createComposeRule()

    private class Keeping(offered: Boolean) : KernelKeeping {
        val asked = mutableListOf<List<KernelKeepRequest>>()
        override val isAvailable = MutableStateFlow(offered)
        override val isPreparing = MutableStateFlow(false)
        override fun keep(requests: List<KernelKeepRequest>) {
            asked += requests
        }
    }

    private val context: Context = ApplicationProvider.getApplicationContext()
    private val keepSelection get() = context.getString(R.string.composer_a11y_keepSelection)

    private fun item(id: String, isVideo: Boolean = false, uri: String = "content://media/external/$id") =
        RecentMediaItem(id, Uri.parse(uri), isVideo, durationMs = 4_000, width = 1920, height = 1080, dateAdded = 0)

    private fun show(keeping: Keeping, count: Int, picked: List<RecentMediaItem>) = compose.setContent {
        CompositionLocalProvider(LocalKernelKeep provides keeping) {
            MeeshyTheme(darkTheme = false) {
                val keep = rememberRecentMediaKernelKeep()
                RecentMediaSelectionBar(count, false, Color.Blue, {}, {}, onKeepInKernel = keep?.let { { it(picked) } })
            }
        }
    }

    @Test
    fun `the whole selection is kept in one batch, each media from the device gallery`() {
        val keeping = Keeping(offered = true)
        val picked = RecentMediaSelection().begin("v1").toggle("i1").pickedAmong(listOf(item("i1"), item("i2"), item("v1", isVideo = true)))
        show(keeping, picked.size, picked)

        compose.onNodeWithContentDescription(keepSelection).performClick()

        val batch = keeping.asked.single()
        assertThat(batch.map { it.url }).containsExactly("content://media/external/v1", "content://media/external/i1").inOrder()
        assertThat(batch.map { it.source }.toSet()).containsExactly(KernelKeepSource.GALLERY)
        assertThat(batch.map { it.mimeType }).containsExactly("video/*", "image/*").inOrder()
        assertThat(batch.map { it.durationMs }).containsExactly(4_000L, null).inOrder()
        assertThat(batch.first().width).isEqualTo(1920)
    }

    @Test
    fun `without the Kernel the verb does not exist`() {
        show(Keeping(offered = false), 2, emptyList())

        compose.onNodeWithContentDescription(keepSelection).assertDoesNotExist()
    }

    @Test
    fun `an empty selection has nothing to keep`() {
        show(Keeping(offered = true), 0, emptyList())

        compose.onNodeWithContentDescription(keepSelection).assertIsNotEnabled()
    }

    @Test
    fun `the quick look of one media offers the verb, and only when the Kernel is there`() {
        val picked = item("i1")
        val offered = Keeping(offered = true)
        var present by mutableStateOf<KernelKeeping>(offered)
        compose.setContent {
            CompositionLocalProvider(LocalKernelKeep provides present) {
                MeeshyTheme(darkTheme = false) {
                    val keep = rememberRecentMediaKernelKeep()
                    RecentMediaPreviewDialog(
                        item = picked, poster = null, accentColor = Color.Blue, isAttached = false, isSelected = false, canEdit = false,
                        onAdd = {}, onToggleSelect = {}, onEdit = {}, onKeepInKernel = keep?.let { { it(listOf(picked)) } }, onDismiss = {},
                    )
                }
            }
        }
        val label = context.getString(R.string.chat_action_keep_in_kernel)

        compose.onNodeWithText(label).performClick()
        assertThat(offered.asked.single().single().url).isEqualTo("content://media/external/i1")

        present = Keeping(offered = false)
        compose.waitForIdle()
        compose.onNodeWithText(label).assertDoesNotExist()
    }

    @Test
    fun `only an address the device shares is asked`() {
        assertThat(item("x", uri = "file:///sdcard/x.jpg").kernelKeepRequest).isNull()
    }
}
