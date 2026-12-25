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
import kotlinx.coroutines.runBlocking
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.core.kernel.keep.KernelKeeping
import me.meeshy.sdk.model.PublicationKeepMedia
import me.meeshy.sdk.model.PublicationKernelKeep
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #24654 — « toute la publication ou ce média », et rien quand le Kernel n'est pas là ou qu'un média ne se lit pas. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w360dp-h800dp-xhdpi")
class PublicationKernelKeeperTest {
    @get:Rule
    val compose = createComposeRule()

    private class RecordingKeep(available: Boolean = true) : KernelKeeping {
        override val isAvailable: StateFlow<Boolean> = MutableStateFlow(available).asStateFlow()
        override val isPreparing: StateFlow<Boolean> = MutableStateFlow(false).asStateFlow()
        val kept = mutableListOf<List<String>>()
        val requests = mutableListOf<KernelKeepRequest>()
        override fun keep(requests: List<KernelKeepRequest>) {
            kept += requests.map { it.url }
            this.requests += requests
        }
    }

    private val three = PublicationKernelKeep("p1", listOf("a", "b", "c").map { PublicationKeepMedia(id = it, url = "https://cdn.test/$it") })

    private fun show(keep: PublicationKernelKeep, keeping: KernelKeeping) {
        compose.setContent {
            MeeshyTheme {
                CompositionLocalProvider(LocalKernelKeep provides keeping) {
                    val keeper = rememberPublicationKernelKeeper()
                    if (keeper.offers(keep)) TextButton(onClick = { keeper.tap(keep) }) { Text("verb") }
                }
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `a publication whose shown media is known asks first, and keeps the whole when told so`() {
        val keeping = RecordingKeep()
        show(three.showing("b"), keeping)

        compose.onNodeWithText("verb").performClick()
        compose.waitForIdle()
        assertThat(keeping.kept).isEmpty()

        compose.onNodeWithText("The post · its 3 media", substring = true).performClick()
        compose.waitForIdle()
        assertThat(keeping.kept).containsExactly(listOf("https://cdn.test/a", "https://cdn.test/b", "https://cdn.test/c"))
    }

    @Test
    fun `this media keeps the one on screen alone`() {
        val keeping = RecordingKeep()
        show(three.showing("b"), keeping)

        compose.onNodeWithText("verb").performClick()
        compose.onNodeWithText("2 of 3", substring = true).performClick()
        compose.waitForIdle()
        assertThat(keeping.kept).containsExactly(listOf("https://cdn.test/b"))
    }

    @Test
    fun `a host that does not know the shown media keeps the whole without asking`() {
        val keeping = RecordingKeep()
        show(three, keeping)

        compose.onNodeWithText("verb").performClick()
        compose.waitForIdle()
        assertThat(keeping.kept.single()).hasSize(3)
    }

    /** #22821 : le geste choisit le compte, et un rendu que rien ne garde s'efface. */
    @Test
    fun `a rendering is kept from a Meeshy address, and erased when nothing keeps it`() {
        val keeping = RecordingKeep()
        var erased = 0
        PublicationKernelKeeper(keeping, isAvailable = true).rendering { true }("content://me.meeshy.app.fileprovider/a.mp4", "video/mp4") { erased++ }
        assertThat(keeping.kept).containsExactly(listOf("content://me.meeshy.app.fileprovider/a.mp4"))
        assertThat(erased).isEqualTo(0)

        PublicationKernelKeeper(keeping, isAvailable = true).rendering { true }("https://cdn.test/a.mp4", "video/mp4") { erased++ }
        PublicationKernelKeeper(keeping, isAvailable = false).rendering { true }("content://me.meeshy.app.fileprovider/a.mp4", "video/mp4") { erased++ }
        assertThat(erased).isEqualTo(2)
        assertThat(keeping.kept).hasSize(1)
    }

    @Test
    fun `a rendering carries the permission to read again, asked only when it is kept`() = runBlocking<Unit> {
        var asked = 0
        val keeping = RecordingKeep()
        PublicationKernelKeeper(keeping, isAvailable = true).rendering { asked++; false }("content://me.meeshy.app.fileprovider/a.mp4", "video/mp4") {}
        assertThat(asked).isEqualTo(0)
        assertThat(keeping.requests.single().isStillPermitted?.invoke()).isFalse()
        assertThat(asked).isEqualTo(1)
    }

    @Test
    fun `without the Kernel, or with one unreadable address, the verb does not exist`() {
        assertThat(PublicationKernelKeeper(RecordingKeep(), isAvailable = false).offers(three)).isFalse()
        assertThat(PublicationKernelKeeper(RecordingKeep(), isAvailable = true).offers(null)).isFalse()
        val mixed = three.copy(whole = three.whole + PublicationKeepMedia(id = "d", url = "file:///tmp/d"))
        assertThat(PublicationKernelKeeper(RecordingKeep(), isAvailable = true).offers(mixed)).isFalse()
        assertThat(PublicationKernelKeeper(RecordingKeep(), isAvailable = true).offers(three)).isTrue()
    }
}
