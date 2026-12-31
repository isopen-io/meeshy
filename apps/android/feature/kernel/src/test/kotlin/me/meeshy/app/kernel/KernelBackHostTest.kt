package me.meeshy.app.kernel

import androidx.activity.ComponentActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import me.meeshy.core.kernel.screen.KernelCodeKind
import me.meeshy.core.kernel.screen.KernelIntroPage
import me.meeshy.core.kernel.screen.KernelSetupStep
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelCreateOutcome
import me.meeshy.core.kernel.vault.KernelPhase
import me.meeshy.core.kernel.vault.KernelVault
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** #23917 — le retour système défait ce qui est posé par-dessus le Kernel avant de le quitter. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class KernelBackHostTest {

    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val photo = thumbnailEntry("photo-1", KernelCategory.IMAGE)

    @After
    fun tearDown() {
        appScope.cancel()
    }

    private fun home() {
        val facts = KernelHomeFacts(
            library = thumbnailLibrary(photo),
            readable = KernelCategory.entries.toSet(),
            recentFolders = listOf(KernelCategory.IMAGE),
            decodeKey = "",
            folderCode = KernelFolderFacts(lockInfo = NO_FAILURE, statusReads = 1),
            isWorking = false,
        )
        val actions = KernelHomeActions(
            decodeEverything = {},
            read = { _, _ -> null },
            unlockCategory = { _, _ -> null },
            delete = {},
            categoryEntered = {},
            categoryLeft = {},
            openSettings = {},
            exit = {},
        )
        show { KernelHome(facts, remember { KernelThumbnails() }, actions) }
    }

    private fun screen(gateway: HostGateway): KernelVault {
        val viewModel = KernelViewModel(gateway, HostClients(), SilentStateEvents, StillForeground, appScope, SystemKernelClock(), memoryPins(), FakeKeepAccount())
        show { KernelScreen(onClose = {}, onCreatePassword = {}, viewModel = viewModel) }
        settle { viewModel.host.value is KernelHost.Ready }
        return (viewModel.host.value as KernelHost.Ready).vault
    }

    private fun show(content: @Composable () -> Unit) = compose.setContent {
        CompositionLocalProvider(LocalReduceMotion provides true) { MeeshyTheme { content() } }
    }

    private fun pressBack() {
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
    }

    private fun shows(text: String) = compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    private fun settle(condition: () -> Boolean) = compose.waitUntil(timeoutMillis = 5_000) {
        compose.waitForIdle()
        condition()
    }

    private fun chip(title: String) = compose.onAllNodes(hasContentDescription(title) and hasClickAction()).onFirst()

    @Test
    fun `back ends the selection, then the folder, and only then lets the Kernel close`() {
        home()
        chip("Images").performClick()
        chip("photo-1.png").performTouchInput { longClick() }
        settle { shows("Delete") }

        pressBack()
        assertThat(shows("Delete")).isFalse()
        assertThat(shows("Leave")).isTrue()
        assertThat(compose.activity.isFinishing).isFalse()

        pressBack()
        assertThat(compose.activity.isFinishing).isFalse()

        pressBack()
        assertThat(compose.activity.isFinishing).isTrue()
    }

    @Test
    fun `back from the destroy confirmation returns to the settings and keeps the Kernel open`() {
        val gateway = HostGateway()
        val vault = screen(gateway)
        assertThat(runBlocking { vault.create("246813") }).isEqualTo(KernelCreateOutcome.CREATED)
        settle { compose.onAllNodes(hasContentDescription("Settings") and hasClickAction()).fetchSemanticsNodes().isNotEmpty() }
        chip("Settings").performClick()
        compose.onNodeWithText("Destroy my Kernel and everything in it").performScrollTo().performClick()
        compose.onAllNodes(hasSetTextAction())[0].performTextInput("delete")

        pressBack()

        settle { shows("Attempt log") }
        assertThat(vault.state.value.phase).isEqualTo(KernelPhase.Open)
        assertThat(gateway.hasVault).isTrue()
        assertThat(compose.activity.isFinishing).isFalse()
    }

    @Test
    fun `back from the assistant of a destroyed Kernel returns to what was destroyed`() {
        screen(HostGateway().apply { destroyedAt = "2026-12-18T10:00:00Z" })
        settle { shows("Create a new Kernel") }
        compose.onNodeWithText("Create a new Kernel").performScrollTo().performClick()
        settle { shows("Skip") }

        pressBack()

        settle { shows("Your Kernel has been destroyed") }
        assertThat(compose.activity.isFinishing).isFalse()
    }

    @Test
    fun `back undoes the assistant one step at a time without losing the choices, then leaves from its first page`() {
        val vault = screen(HostGateway())
        settle { shows("Skip") }
        compose.runOnIdle { vault.setup.update { it.continueIntro().start().chooseKind(KernelCodeKind.DIGITS).continueFromKind() } }
        settle { shows("Create your code") }

        pressBack()
        assertThat(vault.setup.flow.value.step).isEqualTo(KernelSetupStep.CodeKind)
        assertThat(vault.setup.flow.value.kind).isEqualTo(KernelCodeKind.DIGITS)

        pressBack()
        assertThat(vault.setup.flow.value.step).isEqualTo(KernelSetupStep.Welcome)
        assertThat(vault.setup.flow.value.introPage).isEqualTo(KernelIntroPage.ADDING)

        pressBack()
        assertThat(vault.setup.flow.value.introPage).isEqualTo(KernelIntroPage.PURPOSE)
        assertThat(compose.activity.isFinishing).isFalse()

        pressBack()
        assertThat(compose.activity.isFinishing).isTrue()
    }

    @Test
    fun `back does nothing while the Kernel is being created`() {
        val gateway = HostGateway()
        val vault = screen(gateway)
        settle { shows("Skip") }
        gateway.holdNextStatus()
        compose.runOnIdle {
            vault.setup.update {
                it.start().chooseKind(KernelCodeKind.DIGITS).continueFromKind().typed("849273").submitCode(emptyList())
                    .confirm("849273").accept(true).acceptConsent().finishCategories()
            }
        }
        settle { gateway.statusHeld }

        pressBack()

        assertThat(compose.activity.isFinishing).isFalse()
        assertThat(vault.setup.flow.value.step).isEqualTo(KernelSetupStep.Creating)
        gateway.releaseStatus()
        settle { shows("Your Kernel is ready") }
    }
}
