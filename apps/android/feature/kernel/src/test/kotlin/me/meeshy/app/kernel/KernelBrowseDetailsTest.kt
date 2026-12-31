package me.meeshy.app.kernel

import android.text.format.Formatter
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import com.google.common.truth.Truth.assertThat
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelEntry
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** #23920 — la liste et la sélection du Kernel portent les détails d'iOS : taille, balayage, compte, durée. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class KernelBrowseDetailsTest {

    @get:Rule val compose = createComposeRule()

    private val deleted = mutableListOf<List<KernelEntry>>()

    private val report = thumbnailEntry("report", KernelCategory.DOCUMENT)
        .let { it.copy(manifest = it.manifest.copy(name = "report.pdf", mimeType = "application/pdf", plainSize = 2_400_000, thumbnail = null)) }
    private val film = thumbnailEntry("film", KernelCategory.VIDEO).let { it.copy(manifest = it.manifest.copy(durationMs = 12_000)) }

    private fun home(vararg entries: KernelEntry) {
        val facts = KernelHomeFacts(
            library = thumbnailLibrary(*entries),
            readable = KernelCategory.entries.toSet(),
            recentFolders = listOf(KernelCategory.VIDEO),
            decodeKey = "",
            folderCode = KernelFolderFacts(lockInfo = NO_FAILURE, statusReads = 1),
            isWorking = false,
        )
        val actions = KernelHomeActions(
            decodeEverything = {},
            read = { _, _ -> null },
            unlockCategory = { _, _ -> null },
            delete = { deleted += it },
            categoryEntered = {},
            categoryLeft = {},
            openSettings = {},
            exit = {},
        )
        show { KernelHome(facts, remember { KernelThumbnails() }, actions) }
    }

    private fun show(content: @Composable () -> Unit) = compose.setContent {
        CompositionLocalProvider(LocalReduceMotion provides true) { MeeshyTheme { content() } }
    }

    private fun openDocuments() = compose.onAllNodes(hasContentDescription("Documents") and hasClickAction()).onFirst().performScrollTo().performClick()

    private fun shows(text: String) = compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun `a document says its size under its name`() {
        home(report)
        openDocuments()

        assertThat(shows(Formatter.formatShortFileSize(RuntimeEnvironment.getApplication(), 2_400_000))).isTrue()
    }

    @Test
    fun `sweeping a document asks before deleting it, and only it`() {
        home(report)
        openDocuments()

        compose.onNodeWithText("report.pdf").performTouchInput { swipeLeft() }
        compose.waitForIdle()
        assertThat(deleted).isEmpty()

        compose.onNodeWithText("Delete").performClick()
        compose.waitForIdle()
        assertThat(deleted).containsExactly(listOf(report))
    }

    @Test
    fun `cancelling after a sweep keeps the document`() {
        home(report)
        openDocuments()

        compose.onNodeWithText("report.pdf").performTouchInput { swipeLeft() }
        compose.waitForIdle()
        compose.onNodeWithText("Cancel").performClick()
        compose.waitForIdle()

        assertThat(deleted).isEmpty()
        assertThat(shows("report.pdf")).isTrue()
    }

    @Test
    fun `deleting a document is offered to TalkBack without the sweep`() {
        home(report)
        openDocuments()

        val actions = compose.onNodeWithText("report.pdf").fetchSemanticsNode().config[SemanticsActions.CustomActions]

        assertThat(actions.map { it.label }).contains("Delete")
    }

    @Test
    fun `a selection emptied of its last item still says its count`() {
        home(film)
        val tile = compose.onAllNodes(hasContentDescription("film.png") and hasClickAction()).onFirst()
        tile.performTouchInput { longClick() }
        compose.onNodeWithText("1 selected").assertExists()

        tile.performClick()

        compose.onNodeWithText("0 selected").assertExists()
    }

    @Test
    fun `a video wears its duration at the start of its tile`() {
        home(film)

        val tile = compose.onAllNodes(hasContentDescription("film.png") and hasClickAction()).onFirst().getUnclippedBoundsInRoot()
        val duration = compose.onNodeWithText("0:12", useUnmergedTree = true).getUnclippedBoundsInRoot()

        assertThat((duration.left - tile.left).value).isLessThan((tile.right - duration.right).value)
    }
}
