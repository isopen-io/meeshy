package me.meeshy.app.kernel

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertHasNoClickAction
import androidx.compose.ui.test.hasStateDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.core.kernel.screen.KernelCodeKind
import me.meeshy.core.kernel.screen.KernelSettingsPage
import me.meeshy.core.kernel.service.KernelAttemptRow
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelCategoryMode
import me.meeshy.core.kernel.vault.KernelAttemptsRead
import me.meeshy.core.kernel.vault.KernelProblem
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kernel.LocalKernelKeep
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * #24428 — N12 et N13 : l'interrupteur « code propre » d'un dossier, changer le code, le journal des tentatives, et la
 * destruction rendue à l'écran racine. Relecture de la PR #24478 : l'issue d'une tentative se LIT, le journal dit son
 * échec et se relit, un code refusé par la passerelle reste sur le pavé.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class KernelSettingsScreenTest {

    @get:Rule val compose = createComposeRule()

    private fun facts(own: Set<KernelCategory> = emptySet()) = KernelSettingsFacts(
        modes = KernelCategory.entries.associateWith { if (it in own) KernelCategoryMode.OWN_CODE else KernelCategoryMode.INHERITED },
        isWorking = false,
        problem = null,
    )

    private fun actions(
        removed: MutableList<KernelCategory> = mutableListOf(),
        rows: List<KernelAttemptRow> = emptyList(),
        reads: () -> KernelAttemptsRead = { KernelAttemptsRead.Rows(rows) },
        saved: MutableList<String> = mutableListOf(),
        accepts: Boolean = true,
        destroyAsked: () -> Unit = {},
    ) = KernelSettingsActions(
        changeVaultCode = { code, _ -> saved += code; accepts },
        setOwnCode = { _, _ -> true },
        removeOwnCode = { removed += it; true },
        attempts = { reads() },
        requestDestroy = destroyAsked,
    )

    private fun show(page: KernelSettingsPage, actions: KernelSettingsActions, pages: MutableList<KernelSettingsPage?> = mutableListOf()) {
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true) {
                MeeshyTheme { KernelSettings(page, facts(), actions, onPage = { pages += it }) }
            }
        }
    }

    private fun typeCode(code: String) {
        code.forEach { compose.onNodeWithContentDescription(it.toString()).performClick() }
        compose.mainClock.advanceTimeBy(1_000)
        compose.waitForIdle()
    }

    @Test
    fun `turning on a folder's own code asks for that code before anything is sent`() {
        val pages = mutableListOf<KernelSettingsPage?>()
        val removed = mutableListOf<KernelCategory>()
        compose.setContent {
            MeeshyTheme { KernelSettings(KernelSettingsPage.Main, facts(), actions(removed), onPage = { pages += it }) }
        }

        compose.onNodeWithText("Images").performClick()
        compose.waitForIdle()

        assertThat(pages).containsExactly(KernelSettingsPage.OwnCode(KernelCategory.IMAGE))
        assertThat(removed).isEmpty()
    }

    @Test
    fun `turning off a folder's own code removes it at once, without asking a code`() {
        val pages = mutableListOf<KernelSettingsPage?>()
        val removed = mutableListOf<KernelCategory>()
        compose.setContent {
            MeeshyTheme {
                KernelSettings(KernelSettingsPage.Main, facts(own = setOf(KernelCategory.VIDEO)), actions(removed), onPage = { pages += it })
            }
        }

        compose.onNodeWithText("Videos").performClick()
        compose.waitForIdle()

        assertThat(removed).containsExactly(KernelCategory.VIDEO)
        assertThat(pages).isEmpty()
    }

    @Test
    fun `folder codes say what a message opens with, only when the server keeps messages`() {
        val line = "Kept in a message, photos and files open with the Kernel code."
        val rows = listOf("Conversations", "Posts", "Communities").map { "$it, Kernel code" }
        val keeping = KeptServing(false)
        compose.setContent {
            CompositionLocalProvider(LocalKernelKeep provides keeping) {
                MeeshyTheme { KernelSettings(KernelSettingsPage.Main, facts(), actions(), onPage = {}) }
            }
        }
        compose.onNodeWithText(line).assertDoesNotExist()
        rows.forEach { compose.onNodeWithContentDescription(it).assertDoesNotExist() }

        keeping.servesKept.value = true
        compose.waitForIdle()

        compose.onNodeWithText(line).assertExists()
        // Aucun second code n'est possible : une ligne qui se lit, sans interrupteur qui ne ferait rien.
        rows.forEach { compose.onNodeWithContentDescription(it).assertExists().assertHasNoClickAction() }
    }

    @Test
    fun `the journal shows each attempt with its place, partial IP and device`() {
        val rows = listOf(
            KernelAttemptRow(kind = "KERNEL_UNLOCK_FAILED", success = false, at = "2026-12-18T10:00:00Z", device = "Pixel 9", location = "Lyon", ip = "81.2.x.x"),
            KernelAttemptRow(kind = "KERNEL_UNLOCKED", success = true, at = "2026-12-18T10:05:00Z", device = "Pixel 9"),
        )
        compose.setContent {
            MeeshyTheme { KernelSettings(KernelSettingsPage.Journal, facts(), actions(rows = rows), onPage = {}) }
        }

        compose.waitUntil(timeoutMillis = 5_000) {
            compose.onAllNodesWithText("Lyon · 81.2.x.x · Pixel 9").fetchSemanticsNodes().isNotEmpty()
        }
        assertThat(compose.onAllNodesWithText("Pixel 9").fetchSemanticsNodes()).hasSize(1)
    }

    /** #24492 — le modèle, le système et la version que sert la passerelle, lus par TalkBack avec le reste de la ligne. */
    @Test
    fun `the served device is shown whole, in the line the screen reader says`() {
        val device = "iPhone 14 Pro · iOS 18.2 · Meeshy 3.4"
        val rows = listOf(KernelAttemptRow(kind = "KERNEL_UNLOCK_FAILED", success = false, at = "2026-12-18T10:00:00Z", device = device))
        show(KernelSettingsPage.Journal, actions(rows = rows))

        compose.waitUntil(timeoutMillis = 5_000) {
            compose.onAllNodes(hasText("Wrong code") and hasText(device) and hasStateDescription("Failed")).fetchSemanticsNodes().isNotEmpty()
        }
    }

    /** #24492 — la ligne grandit avec un appareil au nom long, même en très grand texte sur un petit écran. Vraies polices : le nom passe à la ligne. */
    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun `a long device is never cut, even in very large text`() {
        val device = "Samsung Galaxy Tab S10 Ultra 5G Enterprise Edition · Android 16 · Meeshy 3.4.12"
        val rows = listOf(KernelAttemptRow(kind = "KERNEL_UNLOCKED", success = true, at = "2026-12-18T10:00:00Z", device = device, location = "Lyon", ip = "81.2.x.x"))
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true, LocalDensity provides Density(1f, 2f)) {
                MeeshyTheme { Box(modifier = Modifier.width(320.dp)) { KernelSettings(KernelSettingsPage.Journal, facts(), actions(rows = rows), onPage = {}) } }
            }
        }

        val place = "Lyon · 81.2.x.x · $device"
        compose.waitUntil(timeoutMillis = 5_000) { compose.onAllNodesWithText(place, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        val drawn = mutableListOf<TextLayoutResult>()
        compose.onNodeWithText(place, useUnmergedTree = true).fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action?.invoke(drawn)
        assertThat(drawn.single().lineCount).isGreaterThan(2)
        assertThat(drawn.single().hasVisualOverflow).isFalse()
    }

    @Test
    fun `each attempt says whether it succeeded or failed to the screen reader`() {
        val rows = listOf(
            KernelAttemptRow(kind = "KERNEL_UNLOCK_FAILED", success = false, at = "2026-12-18T10:00:00Z", device = "Pixel 9", location = "Lyon", ip = "81.2.x.x"),
            KernelAttemptRow(kind = "KERNEL_UNLOCKED", success = true, at = "2026-12-18T10:05:00Z", device = "Pixel 8"),
        )
        show(KernelSettingsPage.Journal, actions(rows = rows))

        compose.waitUntil(timeoutMillis = 5_000) {
            compose.onAllNodes(hasText("Lyon · 81.2.x.x · Pixel 9") and hasStateDescription("Failed")).fetchSemanticsNodes().isNotEmpty()
        }
        assertThat(compose.onAllNodes(hasText("Pixel 8") and hasStateDescription("Succeeded")).fetchSemanticsNodes()).hasSize(1)
    }

    @Test
    fun `each line names its event, an unknown one stays neutral and an unnamed one keeps its outcome`() {
        val rows = listOf(
            KernelAttemptRow(kind = "KERNEL_UNLOCK_FAILED", success = false, at = "2026-12-18T10:00:00Z", device = "okhttp/4.12.0"),
            KernelAttemptRow(kind = "KERNEL_LOCKED", success = false, at = "2026-12-18T10:01:00Z"),
            KernelAttemptRow(kind = "KERNEL_LATER", success = true, at = "2026-12-18T10:02:00Z"),
            KernelAttemptRow(success = true, at = "2026-12-18T10:03:00Z", device = "Pixel 9"),
        )
        show(KernelSettingsPage.Journal, actions(rows = rows))

        compose.waitUntil(timeoutMillis = 5_000) {
            compose.onAllNodes(hasText("Wrong code") and hasText("Android") and hasStateDescription("Failed")).fetchSemanticsNodes().isNotEmpty()
        }
        val said = SemanticsMatcher.keyIsDefined(SemanticsProperties.StateDescription)
        assertThat(compose.onAllNodes(hasText("Kernel paused") and !said).fetchSemanticsNodes()).hasSize(1)
        assertThat(compose.onAllNodes(hasText("Other event") and !said).fetchSemanticsNodes()).hasSize(1)
        assertThat(compose.onAllNodes(hasText("Pixel 9") and hasStateDescription("Succeeded")).fetchSemanticsNodes()).hasSize(1)
    }

    /** #26548 — l'avis envoyé après des ouvertures interrompues n'a pas d'issue ; un réglage changé en a une. Mêmes mots que l'iPhone. */
    @Test
    fun `the notice sent and the changed add setting are named, never another event`() {
        val rows = listOf(
            KernelAttemptRow(kind = "KERNEL_INTERRUPTED_NOTICE", success = true, at = "2026-12-18T10:00:00Z"),
            KernelAttemptRow(kind = "KERNEL_DEPOSIT_SETTING_CHANGED", success = true, at = "2026-12-18T10:01:00Z"),
        )
        show(KernelSettingsPage.Journal, actions(rows = rows))

        compose.waitUntil(timeoutMillis = 5_000) {
            compose.onAllNodes(hasText("Add setting changed") and hasStateDescription("Succeeded")).fetchSemanticsNodes().isNotEmpty()
        }
        val said = SemanticsMatcher.keyIsDefined(SemanticsProperties.StateDescription)
        assertThat(compose.onAllNodes(hasText("Notice sent: interrupted openings") and !said).fetchSemanticsNodes()).hasSize(1)
        assertThat(compose.onAllNodes(hasText("Other event")).fetchSemanticsNodes()).isEmpty()
    }

    @Test
    fun `an interrupted opening is neither a success nor a failure`() {
        val rows = listOf(KernelAttemptRow(kind = "KERNEL_UNLOCK_INTERRUPTED", success = false, at = "2026-12-18T10:00:00Z"))
        show(KernelSettingsPage.Journal, actions(rows = rows))

        compose.waitUntil(timeoutMillis = 5_000) {
            compose.onAllNodes(hasText("Interrupted opening") and hasStateDescription("Interrupted opening")).fetchSemanticsNodes().isNotEmpty()
        }
        assertThat(compose.onAllNodes(hasStateDescription("Failed")).fetchSemanticsNodes()).isEmpty()
    }

    @Test
    fun `a pause for interrupted openings never speaks of failed attempts`() {
        compose.setContent {
            MeeshyTheme { KernelLockout(untilEpochMs = 60_000, failures = 0, now = { 0 }, onElapsed = {}, onDestroyRequest = {}, interrupted = true) }
        }

        compose.onNodeWithText("Several openings were interrupted. Your remaining attempts have not changed.").assertExists()
        assertThat(compose.onAllNodes(hasText("failed", substring = true, ignoreCase = true)).fetchSemanticsNodes()).isEmpty()
    }

    @Test
    fun `a journal that could not be read says why and reads again on Try again`() {
        var calls = 0
        val rows = listOf(KernelAttemptRow(kind = "KERNEL_UNLOCKED", success = true, at = "2026-12-18T10:05:00Z", device = "Pixel 9"))
        show(
            KernelSettingsPage.Journal,
            actions(reads = { calls += 1; if (calls == 1) KernelAttemptsRead.Failed(KernelProblem.GENERIC) else KernelAttemptsRead.Rows(rows) }),
        )

        compose.waitUntil(timeoutMillis = 5_000) { compose.onAllNodesWithText("Try again").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("Try again").performClick()

        compose.waitUntil(timeoutMillis = 5_000) { compose.onAllNodesWithText("Pixel 9").fetchSemanticsNodes().isNotEmpty() }
        assertThat(calls).isEqualTo(2)
    }

    @Test
    fun `a new Kernel code typed twice is saved, then the settings come back`() {
        val pages = mutableListOf<KernelSettingsPage?>()
        val saved = mutableListOf<String>()
        show(KernelSettingsPage.ChangeCode, actions(saved = saved), pages)

        typeCode("975318")
        typeCode("975318")

        compose.waitUntil(timeoutMillis = 5_000) { pages.isNotEmpty() }
        assertThat(saved).containsExactly("975318")
        assertThat(pages).containsExactly(KernelSettingsPage.Main)
    }

    @Test
    fun `a new code the gateway refuses stays on the pad and says so`() {
        val pages = mutableListOf<KernelSettingsPage?>()
        val saved = mutableListOf<String>()
        show(KernelSettingsPage.ChangeCode, actions(saved = saved, accepts = false), pages)

        typeCode("975318")
        typeCode("975318")

        compose.waitUntil(timeoutMillis = 5_000) {
            compose.onAllNodesWithText("An error occurred. Try again.").fetchSemanticsNodes().isNotEmpty()
        }
        assertThat(saved).containsExactly("975318")
        assertThat(pages).isEmpty()
    }

    @Test
    fun `Destroy now hands the destruction to the Kernel screen instead of opening a settings page`() {
        val pages = mutableListOf<KernelSettingsPage?>()
        var asked = 0
        show(KernelSettingsPage.Main, actions(destroyAsked = { asked += 1 }), pages)

        compose.onNodeWithText("Destroy my Kernel and everything in it").performScrollTo().performClick()
        compose.waitForIdle()

        assertThat(asked).isEqualTo(1)
        assertThat(pages).isEmpty()
    }

    @Test
    fun `the presentation is seen again from the settings, and its last page only closes it`() {
        val pages = mutableListOf<KernelSettingsPage?>()
        show(KernelSettingsPage.Intro, actions(), pages)

        repeat(3) { compose.onNodeWithText("Continue").performClick(); compose.waitForIdle() }
        assertThat(pages).isEmpty()
        compose.onNodeWithText("Got it").performClick()
        compose.waitForIdle()

        assertThat(pages).containsExactly(KernelSettingsPage.Main)
    }

    @Test
    fun `choosing a new code says letters are recommended`() {
        show(KernelSettingsPage.ChangeCode, actions())

        assertThat(compose.onAllNodesWithText("Use an alphanumeric code (recommended)").fetchSemanticsNodes()).hasSize(1)
    }

    @Test
    fun `the settings show the five N12 entries`() {
        compose.setContent {
            MeeshyTheme { KernelSettings(KernelSettingsPage.Main, facts(), actions(), onPage = {}) }
        }

        listOf("Change the Kernel code", "Own code per category", "Attempt log", "Watch the introduction again", "Destroy my Kernel and everything in it").forEach {
            assertThat(compose.onAllNodesWithText(it, ignoreCase = true).fetchSemanticsNodes()).isNotEmpty()
        }
    }

    @Test
    fun `changing the code says which kind it is now, and nothing when the gateway does not say`() {
        var served by mutableStateOf<KernelCodeKind?>(KernelCodeKind.ALPHANUMERIC)
        compose.setContent {
            MeeshyTheme { KernelSettings(KernelSettingsPage.Main, facts().copy(codeKind = served), actions(), onPage = {}) }
        }

        compose.onNodeWithContentDescription("Change the Kernel code, Alphanumeric code").assertExists()
        served = KernelCodeKind.DIGITS
        compose.onNodeWithContentDescription("Change the Kernel code, Digit code").assertExists()
        served = null
        compose.onNodeWithContentDescription("Change the Kernel code").assertExists()
    }
}
