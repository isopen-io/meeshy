package me.meeshy.app.kernel

import android.graphics.Bitmap
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import com.google.common.truth.Truth.assertThat
import java.time.Instant
import java.time.ZoneOffset
import java.util.Locale
import me.meeshy.core.kernel.kept.KernelKeptCard
import me.meeshy.core.kernel.kept.KernelKeptLink
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelKeptEntry
import me.meeshy.core.kernel.vault.KernelKeptState
import me.meeshy.core.kernel.vault.KernelKeptSummary
import me.meeshy.core.kernel.vault.KernelLibraryState
import me.meeshy.core.kernel.vault.KernelProblem
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** #26059 — « Publications » et « Communautés » : des cartes relues en direct, ouvertes là où elles vivent. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class KernelBookmarkListTest {

    @get:Rule val compose = createComposeRule()

    private val opened = mutableListOf<KernelKeptLink.Target>()
    private val deleted = mutableListOf<String>()
    private var loads = 0

    private class Source(private val answers: Map<String, KernelBookmarkReading>) : KernelBookmarkSource {
        val asked = mutableListOf<String>()

        override suspend fun read(target: KernelKeptLink.Target): KernelBookmarkReading {
            asked += target.id
            return answers.getValue(target.id)
        }

        override suspend fun image(address: String): Bitmap? = null
    }

    private fun entry(id: String, target: KernelKeptLink.Target) =
        KernelKeptEntry("k-$id", KEPT_AT, KernelKeptSummary.Link(KernelKeptLink(target, "2026-12-24T10:00:00.000Z")), "client-$id")

    private val reel = entry("p1", KernelKeptLink.Post("p1", "REEL"))
    private val club = entry("c1", KernelKeptLink.Community("c1"))
    private val shown = KernelBookmarkReading.Served(KernelBookmarkContent("Awa", "Un\nmatin", null))

    private fun home(source: KernelBookmarkSource, state: KernelKeptState = KernelKeptState(listOf(reel, club), isComplete = true), pick: KernelPick? = null, keeps: Boolean = true) {
        val live = KernelLiveBookmarks(source) { KEPT_AT }
        val facts = KernelHomeFacts(
            library = KernelLibraryState(), readable = KernelCategory.entries.toSet(), recentFolders = emptyList(), decodeKey = "",
            folderCode = KernelFolderFacts(lockInfo = NO_FAILURE, statusReads = 1), isWorking = false, kept = KernelHomeKept(state, live).takeIf { keeps },
        )
        val actions = KernelHomeActions(
            decodeEverything = {}, read = { _, _ -> null }, unlockCategory = { _, _ -> null }, delete = {}, categoryEntered = {}, categoryLeft = {},
            openSettings = {}, exit = {}, kept = KernelKeptActions(loadMore = { loads += 1 }, delete = { deleted += it.id }), openLink = { opened += it },
        )
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true) { MeeshyTheme { KernelHome(facts, remember { KernelThumbnails() }, actions, pick) } }
        }
    }

    private fun chip(title: String) = compose.onAllNodes(hasContentDescription(title) and hasClickAction()).onFirst().performScrollTo().performClick()

    private fun shows(text: String) = compose.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun `a kept reel says who, what and when, and opens where it lives`() {
        home(Source(mapOf("p1" to shown)))
        chip("Posts")

        compose.waitUntil { shows("Awa") }
        assertThat(shows("Reel · Un matin")).isTrue()
        compose.onAllNodes(hasText("Awa") and hasClickAction()).onFirst().performClick()

        assertThat(opened).containsExactly(KernelKeptLink.Post("p1", "REEL"))
    }

    @Test
    fun `communities have their own chip, and one refused is unavailable, never deleted`() {
        home(Source(mapOf("c1" to KernelBookmarkReading.Refused(KernelKeptCard.UNAVAILABLE))))
        chip("Communities")

        compose.waitUntil { shows("Community unavailable") }
        assertThat(shows("Try again") || shows("Retry")).isTrue()
        assertThat(shows("Awa")).isFalse()
    }

    @Test
    fun `sweeping a link asks before removing it`() {
        home(Source(mapOf("p1" to shown)))
        chip("Posts")
        compose.waitUntil { shows("Awa") }

        compose.onNodeWithText("Awa").performTouchInput { swipeLeft() }
        compose.waitForIdle()
        assertThat(deleted).isEmpty()
        compose.onNodeWithText("Remove from Kernel").performClick()
        compose.waitForIdle()

        assertThat(deleted).containsExactly("k-p1")
        assertThat(opened).isEmpty()
    }

    @Test
    fun `in the add panel a link is read, neither opened nor removed`() {
        home(Source(mapOf("p1" to shown)), pick = KernelPick(cap = 10) { _, _ -> })
        chip("Posts")

        compose.waitUntil { shows("Awa") }

        assertThat(compose.onAllNodes(hasText("Awa") and hasClickAction()).fetchSemanticsNodes()).isEmpty()
    }

    @Test
    fun `an empty chip asks for the rest before saying it is empty`() {
        home(Source(emptyMap()), KernelKeptState(listOf(club)))
        chip("Posts")
        compose.waitForIdle()

        assertThat(loads).isEqualTo(1)
        assertThat(shows("keeps its link here")).isFalse()
    }

    @Test
    fun `a list that does not come says so and offers to try again`() {
        home(Source(emptyMap()), KernelKeptState(problem = KernelProblem.UNAVAILABLE))
        chip("Posts")
        compose.waitForIdle()

        assertThat(shows("Couldn")).isTrue()
    }

    @Test
    fun `an older gateway shows neither chip`() {
        home(Source(emptyMap()), keeps = false)

        assertThat(compose.onAllNodes(hasContentDescription("Posts") and hasClickAction()).fetchSemanticsNodes()).isEmpty()
    }

    @Test
    fun `the year of the keep is said only when it is another one`() {
        val now = Instant.parse("2026-12-24T10:00:00Z").toEpochMilli()

        assertThat(keptDay(Instant.parse("2025-03-02T10:00:00Z").toEpochMilli(), now, ZoneOffset.UTC, Locale.US)).contains("2025")
        assertThat(keptDay(now, now, ZoneOffset.UTC, Locale.US)).doesNotContain("2026")
    }

    private companion object {
        val KEPT_AT: Long = Instant.parse("2026-12-24T10:00:00Z").toEpochMilli()
    }
}
