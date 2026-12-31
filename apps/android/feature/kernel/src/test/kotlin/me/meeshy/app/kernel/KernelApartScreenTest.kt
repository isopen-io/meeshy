package me.meeshy.app.kernel

import android.graphics.Bitmap
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.MutableStateFlow
import me.meeshy.core.kernel.kept.KernelKeptLink
import me.meeshy.core.kernel.screen.KernelSettingsPage
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelCategoryMode
import me.meeshy.core.kernel.vault.KernelApartState
import me.meeshy.core.kernel.vault.KernelAttemptsRead
import me.meeshy.core.kernel.vault.KernelCodedFolder
import me.meeshy.core.kernel.vault.KernelKeptEntry
import me.meeshy.core.kernel.vault.KernelKeptState
import me.meeshy.core.kernel.vault.KernelKeptSummary
import me.meeshy.core.kernel.vault.KernelLibraryState
import me.meeshy.core.kernel.vault.KernelLockInfo
import me.meeshy.core.kernel.vault.KernelOwnCodeRemoval
import me.meeshy.core.kernel.vault.KernelProblem
import me.meeshy.core.kernel.vault.KernelSeparateFolder
import me.meeshy.core.kernel.vault.KernelUnlockOutcome
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kernel.LocalKernelKeep
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** #26896 — un genre gardé à part : sa puce demande son code, montre tout ce qu'il tient, et les réglages posent ou retirent ce code. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en-w411dp-h891dp")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class KernelApartScreenTest {

    @get:Rule val compose = createComposeRule()

    private val messages = KernelSeparateFolder.MESSAGES
    private val posts = KernelSeparateFolder.PUBLICATIONS
    private val calls = mutableListOf<String>()
    private val deleted = mutableListOf<String>()

    private val hello = KernelKeptEntry("m1", KEPT_AT, KernelKeptSummary.Message("Awa", KEPT_AT, "text", "Un matin", 0, "c1", "Famille"), "client-m1")
    private val unreadable = KernelKeptEntry("p1", KEPT_AT, KernelKeptSummary.Unreadable, "client-p1")

    private object NoLinks : KernelBookmarkSource {
        override suspend fun read(target: KernelKeptLink.Target): KernelBookmarkReading = error("aucun lien")
        override suspend fun image(address: String): Bitmap? = null
    }

    private fun screen(content: @Composable () -> Unit) = compose.setContent {
        CompositionLocalProvider(LocalReduceMotion provides true, LocalKernelKeep provides KeptServing(true)) { MeeshyTheme { content() } }
    }

    private fun home(
        ownCode: KernelSeparateFolder,
        common: KernelKeptState,
        apart: KernelApartState,
        chip: String,
        folderCode: KernelFolderFacts = KernelFolderFacts(lockInfo = NO_FAILURE, statusReads = 1),
        forgotten: KernelForgottenActions = KernelForgottenActions(),
    ) {
        val facts = KernelHomeFacts(
            library = KernelLibraryState(), readable = KernelCategory.entries.toSet(), recentFolders = emptyList(), decodeKey = "",
            folderCode = folderCode, isWorking = false,
            kept = KernelHomeKept(common, KernelLiveBookmarks(NoLinks) { KEPT_AT }, apart, setOf(ownCode)),
        )
        val actions = KernelHomeActions(
            decodeEverything = {}, read = { _, _ -> null }, unlockCategory = { _, _ -> null }, delete = {}, categoryEntered = {}, categoryLeft = {},
            openSettings = {}, exit = {}, forgotten = forgotten,
            kept = KernelKeptActions(
                reload = { calls += "reload" },
                delete = { deleted += it.id },
                apart = KernelApartActions(
                    arrive = { calls += "arrive $it" },
                    read = { folder, fromStart -> calls += "read $folder $fromStart" },
                    entered = { calls += "entered $it" },
                ),
            ),
        )
        screen { KernelHome(facts, remember { KernelThumbnails() }, actions, null) }
        compose.onAllNodes(hasContentDescription(chip) and hasClickAction()).onFirst().performScrollTo().performClick()
        compose.waitForIdle()
    }

    private fun shows(text: String) = compose.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun `closed, the chip asks for its own code and shows nothing it holds`() {
        home(messages, KernelKeptState(listOf(hello), isComplete = true), KernelApartState(), "Conversations")

        assertThat(shows("Enter the code for the Conversations folder")).isTrue()
        assertThat(shows("Un matin")).isFalse()
        assertThat(calls).containsExactly("entered MESSAGES")
    }

    @Test
    fun `open, the chip shows everything its folder holds, unreadable rows included, and removes them`() {
        home(posts, KernelKeptState(), KernelApartState(mapOf(posts to KernelKeptState(listOf(unreadable), isComplete = true))), "Posts")

        assertThat(shows("Unreadable message")).isTrue()
        assertThat(calls).containsExactly("entered PUBLICATIONS", "arrive PUBLICATIONS")
        compose.onNodeWithText("Unreadable message").performTouchInput { swipeLeft() }
        compose.waitForIdle()
        compose.onNodeWithText("Remove from Kernel").performClick()
        compose.waitForIdle()
        assertThat(deleted).containsExactly("p1")
    }

    @Test
    fun `a first page that failed is read again from the start`() {
        home(messages, KernelKeptState(), KernelApartState(mapOf(messages to KernelKeptState(problem = KernelProblem.GENERIC))), "Conversations")

        compose.onAllNodes(hasClickAction() and (hasContentDescription("Try again") or hasText("Try again"))).onFirst().performClick()
        compose.waitForIdle()

        assertThat(calls.last()).isEqualTo("read MESSAGES true")
    }

    private val lastTry = KernelLockInfo(9, 1, nextConsequenceIsDestroy = true, nextPauseMs = 0, nextFailureDestroys = true)

    private fun closed(recoverable: Boolean?, forgotten: KernelForgottenActions = KernelForgottenActions()) = home(
        messages, KernelKeptState(), KernelApartState(), "Conversations",
        KernelFolderFacts(lockInfo = lastTry, statusReads = 1, recoverable = recoverable?.let { mapOf(messages.folder to it) }.orEmpty()), forgotten,
    )

    @Test
    fun `where a folder code is not counted, its pad says nothing of the Kernel's last try`() {
        closed(recoverable = true)

        assertThat(shows("Enter the code for the Conversations folder")).isTrue()
        assertThat(shows("Forgot code")).isTrue()
    }

    @Test
    fun `an older gateway still counts it, and offers no replacement`() {
        closed(recoverable = null)

        assertThat(shows("Enter the code for the Conversations folder")).isFalse()
        assertThat(shows("Forgot code")).isFalse()
    }

    @Test
    fun `a folder never opened since says so instead of asking the Kernel's code`() {
        closed(recoverable = false)

        compose.onNodeWithText("Forgot code").performClick()
        compose.waitForIdle()

        assertThat(shows("Open this folder once with its own code")).isTrue()
        assertThat(shows("Enter the code for the Conversations folder")).isTrue()
    }

    @Test
    fun `the Kernel's code recognised, the folder goes back under it`() {
        val proven = MutableStateFlow<KernelCodedFolder?>(null)
        home(
            messages, KernelKeptState(), KernelApartState(), "Conversations",
            KernelFolderFacts(statusReads = 1, recoverable = mapOf(messages.folder to true)),
            KernelForgottenActions(
                proven = proven,
                prove = { attempt, folder -> calls += "prove ${folder.target} ${attempt.code}"; proven.value = folder; KernelUnlockOutcome.Opened },
                removeCode = { calls += "remove"; KernelOwnCodeRemoval.Refused(KernelProblem.APART_NOT_EMPTIED) },
                forget = { proven.value = null },
            ),
        )

        compose.onNodeWithText("Forgot code").performClick()
        compose.waitForIdle()
        assertThat(shows("Enter the code for the Conversations folder")).isFalse()
        "246813".forEach { compose.onNodeWithContentDescription(it.toString()).performClick() }
        compose.mainClock.advanceTimeBy(1_000)
        compose.waitUntil(timeoutMillis = 5_000) { proven.value != null }
        compose.onNodeWithText("Open with the Kernel code").performClick()
        compose.waitForIdle()

        assertThat(calls.takeLast(2)).containsExactly("prove KEPT_MESSAGE 246813", "remove").inOrder()
        assertThat(shows("Some items in this folder won't open")).isTrue()
    }

    private fun settings(
        own: Set<KernelSeparateFolder>,
        pages: MutableList<KernelSettingsPage?>,
        start: KernelSettingsPage = KernelSettingsPage.Main,
        removals: List<KernelOwnCodeRemoval> = listOf(KernelOwnCodeRemoval.Removed),
    ) {
        val answers = removals.toMutableList()
        val facts = KernelSettingsFacts(
            modes = KernelCategory.entries.associateWith { KernelCategoryMode.INHERITED }, isWorking = false, problem = null,
            separable = KernelSeparateFolder.entries.toSet(), keptOwnCodes = own,
        )
        val actions = KernelSettingsActions(
            changeVaultCode = { _, _ -> true }, setOwnCode = { _, _ -> true }, removeOwnCode = { true },
            attempts = { KernelAttemptsRead.Rows(emptyList()) }, requestDestroy = {},
            removeKeptCode = { calls += "remove $it"; answers.removeAt(0) },
            unlockKept = { attempt, folder -> calls += "unlock $folder ${attempt.code}"; KernelUnlockOutcome.Opened },
        )
        screen {
            var page by remember { mutableStateOf<KernelSettingsPage>(start) }
            KernelSettings(page, facts, actions, onPage = { next -> pages += next; next?.let { page = it } })
        }
    }

    @Test
    fun `turning on a kept kind's own code asks for that code first`() {
        val pages = mutableListOf<KernelSettingsPage?>()
        settings(emptySet(), pages)

        compose.onNodeWithText("New items move in when you open it", substring = true).assertExists()
        compose.onNodeWithText("Conversations").performScrollTo().performClick()
        compose.waitForIdle()

        assertThat(pages).containsExactly(KernelSettingsPage.KeptCode(messages))
        assertThat(calls).isEmpty()
    }

    @Test
    fun `turning it off asks for the code of a closed folder, then removes it`() {
        val pages = mutableListOf<KernelSettingsPage?>()
        settings(setOf(messages), pages, removals = listOf(KernelOwnCodeRemoval.NeedsItsCode, KernelOwnCodeRemoval.Removed))

        compose.onNodeWithText("Conversations").performScrollTo().performClick()
        compose.waitForIdle()
        "975318".forEach { compose.onNodeWithContentDescription(it.toString()).performClick() }
        compose.mainClock.advanceTimeBy(1_000)
        compose.waitForIdle()
        compose.waitUntil(timeoutMillis = 5_000) { calls.size == 3 }

        assertThat(pages).containsExactly(KernelSettingsPage.KeptCodeRemoval(messages), KernelSettingsPage.Main).inOrder()
        assertThat(calls).containsExactly("remove MESSAGES", "unlock MESSAGES 975318", "remove MESSAGES").inOrder()
    }

    @Test
    fun `a folder that could not be emptied keeps its code and says why`() {
        settings(setOf(messages), mutableListOf(), removals = listOf(KernelOwnCodeRemoval.Refused(KernelProblem.APART_NOT_EMPTIED)))

        compose.onNodeWithText("Conversations").performScrollTo().performClick()
        compose.waitForIdle()

        compose.onNodeWithText("Some items in this folder won't open", substring = true).assertExists()
    }

    private companion object {
        const val KEPT_AT = 1_766_570_400_000L
    }
}
