package me.meeshy.app.kernel

import android.app.Activity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import me.meeshy.core.kernel.screen.KernelCodeKind
import me.meeshy.core.kernel.screen.KernelSetupFlow
import me.meeshy.core.kernel.screen.KernelSetupStep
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
import org.robolectric.util.ReflectionHelpers

/**
 * L'assistant de création dans l'écran My Kernel (#23915, #23918) : ses codes et son étape vivent dans le ViewModel, et
 * l'écran peut partir et revenir.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class KernelSetupScreenTest {

    @get:Rule val compose = createComposeRule()

    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var shown by mutableStateOf(true)
    private lateinit var activity: Activity

    @After
    fun tearDown() {
        appScope.cancel()
    }

    private fun openScreen(gateway: HostGateway): KernelVault {
        val viewModel = KernelViewModel(gateway, HostClients(), SilentStateEvents, StillForeground, appScope, SystemKernelClock(), memoryPins(), FakeKeepAccount())
        compose.setContent {
            activity = LocalContext.current as Activity
            CompositionLocalProvider(LocalReduceMotion provides true) {
                MeeshyTheme { if (shown) KernelScreen(onClose = {}, onCreatePassword = {}, viewModel = viewModel) }
            }
        }
        compose.waitUntil(timeoutMillis = 5_000) { viewModel.host.value is KernelHost.Ready }
        val vault = (viewModel.host.value as KernelHost.Ready).vault
        compose.waitUntil(timeoutMillis = 5_000) { vault.state.value.phase == KernelPhase.Intro }
        return vault
    }

    private fun KernelVault.goTo(change: (KernelSetupFlow) -> KernelSetupFlow) {
        compose.runOnIdle { setup.update(change) }
        compose.waitForIdle()
    }

    private fun toCode(flow: KernelSetupFlow) = flow.start().chooseKind(KernelCodeKind.DIGITS).continueFromKind()

    private fun toConfirm(flow: KernelSetupFlow) = toCode(flow).typed(CODE).submitCode(emptyList())

    private fun tap(code: String) = code.forEach {
        compose.onNode(hasContentDescription(it.toString()) and hasClickAction()).performScrollTo().performClick()
    }

    private fun shows(text: String) = compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    /** Ce que le système pose sur l'activité qu'il détruit pour la refaire (thème, langue, rotation). */
    private fun recreating(isRecreating: Boolean) = compose.runOnIdle {
        ReflectionHelpers.setField(Activity::class.java, activity, "mChangingConfigurations", isRecreating)
        assertThat(activity.isChangingConfigurations).isEqualTo(isRecreating)
    }

    private fun leavesAndComesBack() {
        shown = false
        compose.waitForIdle()
        shown = true
        compose.waitForIdle()
    }

    private fun waitFor(text: String) = compose.waitUntil(timeoutMillis = 5_000) { shows(text) }

    @Test
    fun `the creation pad does not switch to letters`() {
        openScreen(HostGateway()).goTo(::toCode)

        waitFor("Create your code")

        assertThat(shows("Alphanumeric code")).isFalse()
    }

    @Test
    fun `a different code stays on the confirmation and says so, then the right one goes on`() {
        val vault = openScreen(HostGateway())
        vault.goTo(::toConfirm)
        waitFor("Confirm your code")

        tap("849274")
        waitFor("The two codes don't match")
        assertThat(shows("Confirm your code")).isTrue()

        tap(CODE)
        compose.waitUntil(timeoutMillis = 5_000) { vault.setup.flow.value.step == KernelSetupStep.Consent }
    }

    @Test
    fun `the activity recreates its screen, which comes back at the same step`() {
        val vault = openScreen(HostGateway())
        vault.goTo(::toConfirm)
        waitFor("Confirm your code")

        recreating(true)
        leavesAndComesBack()
        recreating(false)

        waitFor("Confirm your code")
        tap(CODE)
        compose.waitUntil(timeoutMillis = 5_000) { vault.setup.flow.value.step == KernelSetupStep.Consent }
    }

    @Test
    fun `leaving the screen for another tab forgets the code, coming back starts over`() {
        val vault = openScreen(HostGateway())
        vault.goTo(::toConfirm)
        waitFor("Confirm your code")

        leavesAndComesBack()

        compose.waitUntil(timeoutMillis = 5_000) {
            compose.onAllNodesWithContentDescription("Page 1 of 4").fetchSemanticsNodes().isNotEmpty()
        }
        assertThat(shows("Confirm your code")).isFalse()
        assertThat(vault.setup.flow.value).isEqualTo(KernelSetupFlow())
    }

    @Test
    fun `a creation goes on to the end while the screen is away`() {
        val gateway = HostGateway()
        val vault = openScreen(gateway)
        gateway.holdNextStatus()
        vault.goTo { toConfirm(it).confirm(CODE).accept(true).acceptConsent().skipCategories() }
        compose.waitUntil(timeoutMillis = 5_000) { gateway.statusHeld }

        shown = false
        compose.waitForIdle()
        gateway.releaseStatus()

        compose.waitUntil(timeoutMillis = 5_000) { vault.state.value.phase is KernelPhase.Locked }
        assertThat(gateway.hasVault).isTrue()
        // Le coffre se verrouille, puis la même tâche oublie le code : on attend cette fin, pas l'instant d'avant.
        compose.waitUntil(timeoutMillis = 5_000) { vault.setup.flow.value.code == null }
        shown = true
        waitFor("Enter your Kernel code")
    }

    private companion object {
        const val CODE = "849273"
    }
}
