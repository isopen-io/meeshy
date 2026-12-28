package me.meeshy.app.kernel

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import com.google.common.truth.Truth.assertThat
import java.io.IOException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import me.meeshy.core.kernel.keep.KernelKeeping
import me.meeshy.core.kernel.screen.KernelCodeKind
import me.meeshy.core.kernel.screen.KernelSetupFlow
import me.meeshy.core.kernel.screen.KernelSetupStep
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelPhase
import me.meeshy.core.kernel.vault.KernelVault
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kernel.LocalKernelKeep
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #23876, #26027, #26028 — l'assistant de création, écran par écran, avec les mots et les états d'iOS. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en-w411dp-h891dp")
class KernelSetupJourneyTest {

    @get:Rule val compose = createComposeRule()

    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var left = 0

    @After
    fun tearDown() {
        appScope.cancel()
    }

    private fun show(
        gateway: HostGateway = HostGateway(),
        owner: KernelSetupOwner = KernelSetupOwner(),
        keeping: KernelKeeping = KernelKeeping.Absent,
        at: (KernelSetupFlow) -> KernelSetupFlow = { it },
    ): KernelVault {
        val vault = KernelVault(gateway, HostOpaque(), appScope)
        vault.setup.update(at)
        val actions = KernelFlowActions(
            create = vault::create,
            unlock = { vault.unlock(it.code, lastTryAccepted = it.lastTryAccepted) },
            destroy = { false },
            createPassword = {},
            pauseElapsed = {},
            retry = {},
            leave = { left += 1 },
        )
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true, LocalKernelSetupOwner provides owner, LocalKernelKeep provides keeping) {
                val state by vault.state.collectAsState()
                MeeshyTheme { KernelSetup(vault.setup, state, actions) }
            }
        }
        compose.waitForIdle()
        return vault
    }

    private val KernelVault.step get() = setup.flow.value.step

    private fun toKind(flow: KernelSetupFlow) = flow.start()
    private fun toField(flow: KernelSetupFlow) = toKind(flow).continueFromKind()
    private fun toDigits(flow: KernelSetupFlow) = toKind(flow).chooseKind(KernelCodeKind.DIGITS).continueFromKind()
    private fun toConfirmField(flow: KernelSetupFlow) = toField(flow).typed(WORDY).submitCode(emptyList())
    private fun toConsentFrom(flow: KernelSetupFlow) = flow.typed(WORDY).submitCode(emptyList()).confirm(WORDY)
    private fun toConsent(flow: KernelSetupFlow) = toDigits(flow).typed(CODE).submitCode(emptyList()).confirm(CODE)
    private fun toCategories(flow: KernelSetupFlow) = toConsent(flow).accept(true).acceptConsent()
    private fun toCreating(flow: KernelSetupFlow) = toCategories(flow).finishCategories()
    private fun withVideoCode(flow: KernelSetupFlow) =
        toCategories(flow).toggle(KernelCategory.VIDEO).finishCategories().submitCategoryCode(OWN).confirmCategoryCode(OWN)

    private fun tapCode(code: String) = code.forEach { compose.onNode(hasContentDescription(it.toString()) and hasClickAction()).performScrollTo().performClick() }

    private fun tapText(text: String) {
        compose.onNode(hasText(text) and hasClickAction()).performClick()
        compose.waitForIdle()
    }

    /** Ce que l'écran montre ou ce qu'un lecteur d'écran en dit : le kit range certains mots dans la seule description. */
    private fun shows(text: String) =
        compose.onAllNodes(hasText(text, substring = true) or hasContentDescription(text, substring = true)).fetchSemanticsNodes().isNotEmpty()

    private fun waitFor(text: String) = compose.waitUntil(timeoutMillis = 5_000) { shows(text) }

    private fun KernelVault.waitForStep(step: KernelSetupStep) = compose.waitUntil(timeoutMillis = 5_000) { this.step == step }

    @Test
    fun `the presentation turns its four pages, then the creation begins`() {
        val vault = show()
        assertThat(shows("Page 1 of 4")).isTrue()

        repeat(3) { tapText("Continue") }

        assertThat(shows("Page 4 of 4")).isTrue()
        assertThat(shows("Force it and it self-destructs")).isTrue()
        tapText("Create my Kernel")
        assertThat(vault.step).isEqualTo(KernelSetupStep.CodeKind)
    }

    /** #26060 — la première page dit et dessine ce qui se garde : rien de plus que ce serveur ne sait tenir. */
    @Test
    fun `the first page promises only what the server keeps`() {
        val keeping = KeptServing(false)
        show(keeping = keeping)
        assertThat(shows("Keep your images, videos, documents and music without posting them.")).isTrue()
        assertThat(listOf("messages", "posts", "communities").filter(::shows)).isEmpty()

        keeping.servesKept.value = true
        compose.waitForIdle()

        assertThat(shows("Keep photos, videos, sounds, documents, messages, posts and communities.")).isTrue()
        assertThat(shows("without posting them")).isFalse()
    }

    @Test
    fun `the first scene stores a message, a post and a community only once the server keeps them`() {
        val keeping = KeptServing(false)
        var beat by mutableIntStateOf(0)
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true, LocalKernelKeep provides keeping) {
                MeeshyTheme { Box { KernelPurposeScene(beat) } }
            }
        }
        val drawn = { KernelKeptFolder.entries.filter { compose.onAllNodesWithTag(kernelKeptDiscTag(it)).fetchSemanticsNodes().isNotEmpty() } }
        assertThat(drawn()).isEmpty()

        keeping.servesKept.value = true
        (0..KernelCategory.entries.size).forEach {
            beat = it
            compose.waitForIdle()
            assertThat(drawn()).containsExactlyElementsIn(KernelKeptFolder.entries)
        }
    }

    /** Une conversation entière ne se garde pas encore : la présentation dit « Messages », comme sur iPhone. */
    @Test
    fun `the presentation names what the server keeps, and only that`() {
        val keeping = KeptServing(false)
        show(keeping = keeping) { it.continueIntro() }
        val kept = listOf("Messages", "Posts", "Communities")
        assertThat(shows("Touch and hold a photo, video, sound or file")).isTrue()
        assertThat(shows("Documents")).isTrue()
        assertThat(kept.filter(::shows)).isEmpty()

        keeping.servesKept.value = true
        compose.waitForIdle()

        assertThat(shows("Message or file: touch and hold. Post or community: menu.")).isTrue()
        assertThat(shows("Documents")).isTrue()
        assertThat(kept.filter(::shows)).isEqualTo(kept)
        assertThat(shows("Conversations")).isFalse()
    }

    @Test
    fun `the presentation can be skipped, and only promises an email when there is an address`() {
        val vault = show { flow -> (1..3).fold(flow) { page, _ -> page.continueIntro() } }
        assertThat(shows("an email alerts you")).isFalse()
        compose.onAllNodesWithText("Skip").assertCountEquals(0)

        compose.runOnIdle { vault.setup.update { it.showIntroPage(it.introPage.previous!!) } }
        compose.waitForIdle()
        tapText("Skip")

        assertThat(vault.step).isEqualTo(KernelSetupStep.CodeKind)
    }

    @Test
    fun `each numbered step says where it stands`() {
        val vault = show(at = ::toKind)
        assertThat(shows("Step 1 of 5")).isTrue()

        compose.runOnIdle { vault.setup.update(KernelSetupFlow::continueFromKind) }
        compose.waitForIdle()

        assertThat(shows("Step 2 of 5")).isTrue()
    }

    @Test
    fun `the alphanumeric code is recommended and chosen first`() {
        val vault = show(at = ::toKind)
        assertThat(shows("Recommended")).isTrue()
        compose.onNode(hasText("Alphanumeric code") and hasClickAction()).assertIsSelected()

        tapText("6-digit code")

        assertThat(vault.setup.flow.value.kind).isEqualTo(KernelCodeKind.DIGITS)
        compose.onNode(hasText("6-digit code") and hasClickAction()).assertIsSelected()
    }

    @Test
    fun `the information button unfolds the explanation of the code, and it folds with the step`() {
        val vault = show(at = ::toField)
        assertThat(shows("Your code never leaves your phone")).isFalse()

        compose.onNodeWithContentDescription("Explanation").performClick()
        compose.waitForIdle()
        assertThat(shows("Your code never leaves your phone")).isTrue()

        compose.runOnIdle { vault.setup.update(::toConsentFrom) }
        compose.waitForIdle()
        assertThat(shows("Your code never leaves your phone")).isFalse()
        compose.onNodeWithContentDescription("Explanation").performClick()
        compose.waitForIdle()
        assertThat(shows("At the 10th, it is destroyed")).isTrue()
    }

    /** Une étape bloquée ou finie n'offre rien à lire en plus : seuls le code et le consentement ont une décision à éclairer. */
    @Test
    fun `the information button is only offered on the code and on the consent`() {
        val vault = show()
        val offered = steps().filter { (_, flow) ->
            compose.runOnIdle { vault.setup.update { flow } }
            compose.waitForIdle()
            shows("Explanation")
        }.map { it.first }

        assertThat(offered).containsExactly("code", "digits", "consent")
    }

    /** « Prêt » et la création suivent le coffre : leurs témoins sont plus bas. */
    private fun steps(): List<Pair<String, KernelSetupFlow>> {
        val folder = toCategories(KernelSetupFlow()).toggle(KernelCategory.VIDEO).finishCategories()
        return listOf(
            "presentation" to KernelSetupFlow(),
            "kind" to toKind(KernelSetupFlow()),
            "code" to toField(KernelSetupFlow()),
            "digits" to toDigits(KernelSetupFlow()),
            "confirm" to toConfirmField(KernelSetupFlow()),
            "consent" to toConsent(KernelSetupFlow()),
            "categories" to toCategories(KernelSetupFlow()),
            "folder code" to folder,
            "folder confirm" to folder.submitCategoryCode(OWN),
        )
    }

    @Test
    fun `an alphanumeric code goes on only once its four rules are met`() {
        val vault = show(owner = KernelSetupOwner(personalWords = listOf("margot")), at = ::toField)
        compose.onNodeWithText("Continue").assertIsNotEnabled()

        compose.onNode(hasSetTextAction()).performTextInput("margot2026x")
        compose.onNodeWithText("Continue").assertIsNotEnabled()

        compose.runOnIdle { vault.setup.update { it.typed(WORDY) } }
        compose.onNodeWithText("Continue").assertIsEnabled().performClick()
        compose.waitForIdle()

        assertThat(vault.step).isEqualTo(KernelSetupStep.ConfirmCode)
    }

    @Test
    fun `an easy digit code is refused with the rule it breaks`() {
        val vault = show(at = ::toDigits)

        tapCode("123456")
        waitFor("Not a sequence")

        assertThat(vault.step).isEqualTo(KernelSetupStep.CreateCode)
        assertThat(vault.setup.flow.value.code).isNull()
    }

    @Test
    fun `going back keeps the code and the choices already made`() {
        val vault = show { toCategories(it).toggle(KernelCategory.AUDIO) }

        compose.onNodeWithContentDescription("Back").performClick()
        compose.waitForIdle()
        assertThat(vault.step).isEqualTo(KernelSetupStep.Consent)
        assertThat(vault.setup.flow.value.acceptedNoRecovery).isTrue()

        tapText("Continue")
        assertThat(vault.step).isEqualTo(KernelSetupStep.Categories)
        assertThat(vault.setup.flow.value.ownCode).containsExactly(KernelCategory.AUDIO)
        assertThat(vault.setup.flow.value.code).isEqualTo(CODE)
    }

    @Test
    fun `a different alphanumeric code stays on the confirmation, says so, and the right one goes on`() {
        val vault = show(at = ::toConfirmField)

        compose.onNode(hasSetTextAction()).performTextInput("k7m2p9xb")
        tapText("Continue")
        assertThat(vault.step).isEqualTo(KernelSetupStep.ConfirmCode)
        assertThat(shows("The two codes don't match")).isTrue()

        compose.onNode(hasSetTextAction()).performTextInput(WORDY)
        tapText("Continue")
        assertThat(vault.step).isEqualTo(KernelSetupStep.Consent)
    }

    @Test
    fun `the consent shows the whole ladder and the masked address`() {
        show(owner = KernelSetupOwner(alertAddress = "m•••@example.com"), at = ::toConsent)

        assertThat(shows("3, 1 h")).isTrue()
        assertThat(shows("5, 12 h")).isTrue()
        assertThat(shows("7–9, 48 h")).isTrue()
        assertThat(shows("10, destroyed")).isTrue()
        assertThat(shows("Alerts sent to m•••@example.com")).isTrue()
    }

    @Test
    fun `without an address, the consent promises no email`() {
        show(at = ::toConsent)

        assertThat(shows("An email goes out")).isFalse()
        assertThat(shows("Alerts sent to")).isFalse()
    }

    @Test
    fun `a folder chooses its own code, a different confirmation comes back to it`() {
        val vault = show(at = ::toCategories)
        assertThat(shows("Skip, everything uses the Kernel code")).isFalse()

        compose.onNode(hasContentDescription("Videos", substring = true) and hasClickAction()).performScrollTo().performClick()
        compose.waitForIdle()
        assertThat(shows("Their code is created at the next step.")).isTrue()
        tapText("Create my Kernel")
        assertThat(vault.step).isEqualTo(KernelSetupStep.CategoryCode(KernelCategory.VIDEO))

        tapCode(OWN)
        vault.waitForStep(KernelSetupStep.CategoryConfirm(KernelCategory.VIDEO))
        compose.waitForIdle()
        tapCode("735195")
        vault.waitForStep(KernelSetupStep.CategoryCode(KernelCategory.VIDEO))
        waitFor("The two codes don't match")
    }

    @Test
    fun `Ready says how to add a message too, once the server keeps them`() {
        show(keeping = KeptServing(true), at = ::toCreating)

        waitFor("Your Kernel is ready")

        assertThat(shows("Message or file: touch and hold. Post or community: menu.")).isTrue()
    }

    @Test
    fun `the creation ends on Ready, which says how to add`() {
        val vault = show(at = ::toCreating)

        waitFor("Your Kernel is ready")

        assertThat(shows("4 categories, all with the Kernel code")).isTrue()
        assertThat(shows("Touch and hold a photo, video, sound or file")).isTrue()
        assertThat(shows("Explanation")).isFalse()
        tapText("Open my Kernel")
        assertThat(vault.step).isEqualTo(KernelSetupStep.Welcome)
        assertThat(vault.state.value.phase).isEqualTo(KernelPhase.Open)
    }

    @Test
    fun `an interrupted creation says nothing exists, and tries again with the same code`() {
        val gateway = HostGateway().apply { setupFailure = IOException("offline") }
        val vault = show(gateway, at = ::toCreating)
        waitFor("Creation interrupted")
        assertThat(gateway.hasVault).isFalse()
        assertThat(shows("Explanation")).isFalse()

        gateway.setupFailure = null
        tapText("Try again")

        waitFor("Your Kernel is ready")
        assertThat(vault.setup.flow.value.code).isNull()
    }

    @Test
    fun `an interrupted creation can wait, and what was typed is forgotten`() {
        val vault = show(HostGateway().apply { setupFailure = IOException("offline") }, at = ::toCreating)
        waitFor("Creation interrupted")

        tapText("Resume later")

        assertThat(left).isEqualTo(1)
        assertThat(vault.setup.flow.value).isEqualTo(KernelSetupFlow())
    }

    @Test
    fun `a folder code that could not be set is said, then set on retry`() {
        val gateway = HostGateway().apply { codeFailure = IOException("offline") }
        val vault = show(gateway, at = ::withVideoCode)
        waitFor("Folder code not set yet")
        assertThat(shows("Videos still open with the Kernel code.")).isTrue()

        gateway.codeFailure = null
        tapText("Try again")

        vault.waitForStep(KernelSetupStep.Ready)
        waitFor("4 categories, 1 with their own code")
    }

    @Test
    fun `a pending folder code can be given up for the Kernel code`() {
        val vault = show(HostGateway().apply { codeFailure = IOException("offline") }, at = ::withVideoCode)
        waitFor("Folder code not set yet")

        tapText("Keep the Kernel code")

        vault.waitForStep(KernelSetupStep.Ready)
        waitFor("4 categories, all with the Kernel code")
    }

    @Test
    fun `a Kernel closed again asks for its code, then sets the pending folder code`() {
        val gateway = HostGateway().apply { codeFailure = IOException("offline") }
        val vault = show(gateway, at = ::withVideoCode)
        waitFor("Folder code not set yet")

        appScope.launch { vault.lock() }
        waitFor("Open your Kernel to set their code")
        gateway.codeFailure = null
        tapCode(CODE)

        vault.waitForStep(KernelSetupStep.Ready)
        assertThat(vault.setup.flow.value.appliedOwn).isEqualTo(1)
    }

    private companion object {
        const val CODE = "849273"
        const val OWN = "735194"
        const val WORDY = "k7m2p9xa"
    }
}
