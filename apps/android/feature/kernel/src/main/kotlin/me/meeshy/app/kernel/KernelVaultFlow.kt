package me.meeshy.app.kernel

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import me.meeshy.core.kernel.screen.KernelBack
import me.meeshy.core.kernel.screen.KernelCodeKind
import me.meeshy.core.kernel.screen.KernelRootLaw
import me.meeshy.core.kernel.vault.KernelCreateOutcome
import me.meeshy.core.kernel.vault.KernelPhase
import me.meeshy.core.kernel.vault.KernelSetupAssistant
import me.meeshy.core.kernel.vault.KernelUnlockOutcome
import me.meeshy.core.kernel.vault.KernelVault
import me.meeshy.core.kernel.vault.KernelVaultState
import me.meeshy.feature.kernel.R

/** Ce que le parcours du coffre demande à son hôte : les écritures vont au bout sur la portée du coffre. */
internal class KernelFlowActions(
    val create: suspend (String, KernelCodeKind?) -> KernelCreateOutcome,
    val unlock: suspend (String) -> KernelUnlockOutcome?,
    val destroy: suspend (String) -> Boolean,
    val createPassword: () -> Unit,
    val pauseElapsed: suspend () -> Unit,
    val retry: () -> Unit,
    val leave: () -> Unit,
    val accountHasPassword: suspend () -> Boolean? = { null },
)

/**
 * Le coffre tant qu'on n'y est pas — destruction demandée, assistant, porte, pause, Kernel détruit —, UN parcours que
 * My Kernel et la feuille « Ajouter au Kernel » partagent (miroir de `KernelRootView` d'iOS, que la feuille G6 monte
 * aussi). [open] rend ce que chacun montre une fois dedans, et reçoit de quoi demander la destruction.
 *
 * L'hôte de la destruction (N14) est hissé au-dessus de la phase : il reste composé quand la destruction referme le
 * coffre (Open → Loading → Destroyed) — relecture de la PR #24478.
 */
@Composable
internal fun KernelVaultFlow(
    vault: KernelVault,
    state: KernelVaultState,
    settingUp: Boolean,
    onSettingUp: (Boolean) -> Unit,
    actions: KernelFlowActions,
    padModifier: Modifier = Modifier.fillMaxSize(),
    hint: String? = null,
    open: @Composable (requestDestroy: () -> Unit) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var destroying by remember { mutableStateOf(false) }
    val requestDestroy = remember { { destroying = true } }
    if (destroying) {
        KernelDestroyConfirm(
            isWorking = state.isWorking,
            problem = state.lastError,
            onDestroy = actions.destroy,
            onCreatePassword = actions.createPassword,
            onClose = { destroying = false },
            accountHasPassword = actions.accountHasPassword,
        )
        return
    }
    val setup by vault.setup.flow.collectAsStateWithLifecycle()
    val creating = KernelSetupAssistant.inProgress(setup)
    val recreating = settingUp && state.phase is KernelPhase.Destroyed
    LaunchedEffect(creating, setup.step, state.phase) {
        vault.setup.settle()
        // L'hôte garde le parcours monté tant que l'assistant n'a pas fini, coffre ouvert compris.
        if (creating) onSettingUp(true) else if (state.phase != KernelPhase.Loading && !recreating) onSettingUp(false)
    }
    if (KernelRootLaw.showsSetup(state.phase, settingUp = creating || recreating)) {
        // Composé avant l'assistant, qui défait d'abord ses propres étapes.
        val back = KernelBack.resolve(recreating = recreating && !creating)
        BackHandler(enabled = back == KernelBack.LEAVE_ASSISTANT) { if (!state.isWorking) onSettingUp(false) }
        KernelSetup(vault.setup, state, actions)
        return
    }
    when (val phase = state.phase) {
        KernelPhase.Loading, KernelPhase.Intro -> KernelLoading(stringResource(R.string.kernel_loading))
        KernelPhase.Unavailable -> KernelMessage(stringResource(R.string.kernel_unavailable))
        is KernelPhase.Failed -> KernelMessage(problemLine(phase.problem), onRetry = actions.retry)
        is KernelPhase.Locked -> KernelUnlockGate(
            info = phase.info,
            statusReads = state.statusReads,
            isWorking = state.isWorking,
            createdWhileLeaving = state.createdWhileLeaving,
            creationUnconfirmed = state.creationUnconfirmed,
            onUnlock = actions.unlock,
            onCancel = actions.leave,
            door = state.door,
            padModifier = padModifier,
            hint = hint,
            codeKind = state.status?.codeKind,
            onShown = vault::codePadShown,
        )
        is KernelPhase.PausedUntil -> KernelLockout(
            untilEpochMs = phase.untilEpochMs,
            failures = phase.failures,
            now = vault::now,
            onElapsed = { scope.launch { actions.pauseElapsed() } },
            onDestroyRequest = requestDestroy,
            interrupted = phase.interrupted,
        )
        is KernelPhase.Destroyed -> KernelDestroyed(phase.atEpochMs, phase.cause, onRecreate = { onSettingUp(true) })
        KernelPhase.Open -> open(requestDestroy)
    }
}
