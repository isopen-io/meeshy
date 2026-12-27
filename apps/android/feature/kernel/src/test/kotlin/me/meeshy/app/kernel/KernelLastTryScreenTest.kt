package me.meeshy.app.kernel

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelCreateOutcome
import me.meeshy.core.kernel.vault.KernelPhase
import me.meeshy.core.kernel.vault.KernelPhases
import me.meeshy.core.kernel.vault.KernelUnlockOutcome
import me.meeshy.core.kernel.vault.KernelVault
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #26547 — l'écran est resté là pendant que des codes faux se comptaient ailleurs : l'avertissement d'abord, l'essai ensuite. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en-w411dp-h891dp")
class KernelLastTryScreenTest {

    @get:Rule val compose = createComposeRule()

    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val gateway = HostGateway()

    @After
    fun tearDown() = appScope.cancel()

    private suspend fun founded(): KernelVault = KernelVault(gateway, HostOpaque(), appScope).also {
        assertThat(it.create(CODE)).isEqualTo(KernelCreateOutcome.CREATED)
    }

    private fun type(code: String) = code.forEach { compose.onNodeWithContentDescription(it.toString()).performClick() }

    private fun shows(text: String) = compose.onAllNodes(hasText(text)).fetchSemanticsNodes().isNotEmpty()

    private fun warnsThenSends() {
        gateway.nextFailureDestroys = true
        val before = gateway.tries.get()

        type(CODE)
        compose.waitUntil(5_000) { shows(WARNING) }
        compose.waitForIdle()
        assertThat(gateway.tries.get()).isEqualTo(before)

        compose.onNode(hasText("Enter my code") and hasClickAction()).performClick()
        compose.waitUntil(5_000) { compose.onAllNodes(hasContentDescription("5")).fetchSemanticsNodes().isNotEmpty() }
        assertWithMessage("un code retenu n'est pas un code refusé").that(shows("Incorrect code.")).isFalse()
        assertThat(shows(WARNING)).isFalse()

        type(CODE)
        compose.waitUntil(5_000) { gateway.tries.get() == before + 1 }
    }

    @Test
    fun `a held vault code warns first, then leaves once typed again`() {
        val vault = runBlocking { founded().also { it.lock() } }
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true) {
                val state by vault.state.collectAsState()
                MeeshyTheme {
                    KernelVaultFlow(vault, state, settingUp = false, onSettingUp = {}, actions = actions(vault)) { KernelMessage("in") }
                }
            }
        }

        warnsThenSends()

        compose.waitUntil(5_000) { vault.state.value.phase == KernelPhase.Open }
    }

    @Test
    fun `a held folder code warns first, then leaves once typed again`() {
        val vault = runBlocking { founded() }
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true) {
                val state by vault.state.collectAsState()
                MeeshyTheme {
                    Box {
                        KernelUnlockGate(
                            info = state.status?.let(KernelPhases::lockInfo) ?: NO_FAILURE, statusReads = state.statusReads, isWorking = state.isWorking,
                            createdWhileLeaving = false, creationUnconfirmed = false,
                            onUnlock = { vault.unlock(it.code, KernelCategory.VIDEO, lastTryAccepted = it.lastTryAccepted) },
                            onCancel = {}, category = KernelCategory.VIDEO,
                        )
                    }
                }
            }
        }

        warnsThenSends()

        assertThat(vault.isOpen).isTrue()
    }

    /** La feuille « Ajouter au Kernel » passe par la même règle, et rend l'accord au coffre. */
    @Test
    fun `the keep sheet holds the last try until it is accepted`() = runBlocking<Unit> {
        val kept = KeepGateway(gateway)
        founded().leave().join()
        val parts = KeepParts(kept, appScope)
        parts.coordinator.present(KernelKeepBatch(listOf(keptMedia("plage.jpg")), "me"))
        val sheet = parts.viewModel()
        withTimeout(5_000) { while ((sheet.host.value as? KernelHost.Ready)?.vault?.state?.value?.phase !is KernelPhase.Locked) delay(2) }
        gateway.nextFailureDestroys = true

        assertThat(sheet.unlock(CODE, null)).isEqualTo(KernelUnlockOutcome.LastTry)
        assertThat(gateway.tries.get()).isEqualTo(0)

        assertThat(sheet.unlock(CODE, null, lastTryAccepted = true)).isEqualTo(KernelUnlockOutcome.Opened)
        assertThat(gateway.tries.get()).isEqualTo(1)
    }

    private fun actions(vault: KernelVault) = KernelFlowActions(
        create = vault::create, unlock = { vault.unlock(it.code, lastTryAccepted = it.lastTryAccepted) }, destroy = { false },
        createPassword = {}, pauseElapsed = {}, retry = {}, leave = {},
    )

    private companion object {
        const val CODE = "246813"
        const val WARNING = "One more failure will permanently destroy your Kernel"
    }
}
