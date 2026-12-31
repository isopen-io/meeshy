package me.meeshy.app.kernel

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import me.meeshy.core.kernel.screen.KernelCodeKind
import me.meeshy.core.kernel.vault.KernelCodedFolder
import me.meeshy.core.kernel.vault.KernelDoorState
import me.meeshy.core.kernel.vault.KernelLockInfo
import me.meeshy.core.kernel.vault.KernelOwnCodeRemoval
import me.meeshy.core.kernel.vault.KernelProblem
import me.meeshy.core.kernel.vault.KernelUnlockOutcome
import me.meeshy.feature.kernel.R
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyButtonWidth
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Ce que le code d'un dossier demande au coffre, dans l'accueil comme dans les réglages. */
internal data class KernelFolderFacts(
    val lockInfo: KernelLockInfo = NO_FAILURE,
    val statusReads: Int = 0,
    val isWorking: Boolean = false,
    val door: KernelDoorState = KernelDoorState(),
    val problem: KernelProblem? = null,
    /** La forme du code du KERNEL, redemandé quand celui du dossier est oublié. */
    val codeKind: KernelCodeKind? = null,
    /** Par dossier à code propre : son code se remplace-t-il avec celui du Kernel (#26902) ? Absent face à une passerelle qui ne le sait pas. */
    val recoverable: Map<String, Boolean> = emptyMap(),
)

/** « Code oublié » : le code du Kernel, puis un nouveau code ou aucun. */
internal class KernelForgottenActions(
    val proven: StateFlow<KernelCodedFolder?> = MutableStateFlow(null),
    val prove: suspend (KernelCodeTry, KernelCodedFolder) -> KernelUnlockOutcome? = { _, _ -> null },
    val setCode: suspend (String) -> Boolean = { false },
    val removeCode: suspend () -> KernelOwnCodeRemoval = { KernelOwnCodeRemoval.Refused(KernelProblem.UNAVAILABLE) },
    val forget: () -> Unit = {},
)

/**
 * Le pavé d'un dossier fermé, et « Code oublié » dessous (#26902, miroir de `KernelFolderResetSheet` d'iOS). Un code de dossier faux ne se
 * compte pas : rien ne se dit de ce qui reste avant une pause. Celui du Kernel, redemandé ici, se compte pour de vrai. Quitter l'écran
 * efface la clé rendue. [onReset] : le dossier a son nouveau code, ou n'en a plus.
 */
@Composable
internal fun KernelFolderGate(
    folder: KernelCodedFolder,
    facts: KernelFolderFacts,
    forgotten: KernelForgottenActions,
    onUnlock: suspend (KernelCodeTry) -> KernelUnlockOutcome?,
    onCancel: () -> Unit,
    onShown: suspend () -> Unit = {},
    onReset: () -> Unit = {},
) {
    var asking by remember(folder) { mutableStateOf(false) }
    val proven by forgotten.proven.collectAsStateWithLifecycle()
    DisposableEffect(folder) { onDispose { if (asking) forgotten.forget() } }
    val recoverable = facts.recoverable[folder.target]
    if (!asking) {
        return Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxSize()) {
            Box(contentAlignment = Alignment.TopCenter, modifier = Modifier.weight(1f).fillMaxWidth()) {
                KernelUnlockGate(
                    info = if (recoverable == null) facts.lockInfo else KernelLockInfo.UNCOUNTED,
                    statusReads = facts.statusReads,
                    isWorking = facts.isWorking,
                    createdWhileLeaving = false,
                    creationUnconfirmed = false,
                    onUnlock = onUnlock,
                    onCancel = onCancel,
                    door = facts.door,
                    category = (folder as? KernelCodedFolder.Media)?.category,
                    onShown = onShown,
                    kept = (folder as? KernelCodedFolder.Kept)?.folder,
                )
            }
            recoverable?.let { ForgottenEntry(it, enabled = !facts.isWorking, onAsk = { asking = true }) }
        }
    }
    val leave = {
        forgotten.forget()
        asking = false
    }
    BackHandler { if (!facts.isWorking || proven != folder) leave() }
    if (proven == folder) return ForgottenChoice(folder, facts, forgotten, onReset)
    KernelUnlockGate(
        info = facts.lockInfo,
        statusReads = facts.statusReads,
        isWorking = facts.isWorking,
        createdWhileLeaving = false,
        creationUnconfirmed = false,
        onUnlock = { attempt -> forgotten.prove(attempt, folder) },
        onCancel = leave,
        door = facts.door,
        codeKind = facts.codeKind,
        onShown = onShown,
        detail = stringResource(R.string.kernel_forgot_action),
    )
}

/** Un dossier d'avant, jamais rouvert depuis : on le dit, à la place du bouton. */
@Composable
private fun ForgottenEntry(recoverable: Boolean, enabled: Boolean, onAsk: () -> Unit) {
    var refused by remember { mutableStateOf(false) }
    val modifier = Modifier.navigationBarsPadding().padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.sm)
    if (refused && !recoverable) {
        return Text(
            text = stringResource(R.string.kernel_forgot_unavailable),
            style = MaterialTheme.typography.bodySmall,
            color = MeeshyTheme.tokens.textSecondary,
            textAlign = TextAlign.Center,
            modifier = modifier,
        )
    }
    MeeshyButton(
        title = stringResource(R.string.kernel_forgot_action),
        onClick = { if (recoverable) onAsk() else refused = true },
        kind = MeeshyButtonKind.Text,
        enabled = enabled,
        modifier = modifier,
    )
}

/** Le code du Kernel est reconnu : un nouveau code pour ce dossier, ou celui du Kernel. */
@Composable
private fun ForgottenChoice(folder: KernelCodedFolder, facts: KernelFolderFacts, forgotten: KernelForgottenActions, onReset: () -> Unit) {
    val scope = rememberCoroutineScope()
    var choosing by remember { mutableStateOf(false) }
    var pending by remember { mutableStateOf(false) }
    var refused by remember { mutableStateOf<KernelProblem?>(null) }
    val busy = pending || facts.isWorking
    val title = stringResource(R.string.kernel_settings_categoryCode, codedFolderTitle(folder))
    val work: (suspend () -> Unit) -> Unit = { block ->
        if (!pending) {
            pending = true
            scope.launch {
                try {
                    block()
                } finally {
                    pending = false
                }
            }
        }
    }
    if (choosing) {
        BackHandler { if (!busy) choosing = false }
        return KernelNewCodePad(title, isWorking = busy, problem = facts.problem, save = { code, _ -> forgotten.setCode(code) }, work = work, onSaved = onReset)
    }
    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(MeeshySpacing.xxxl),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.lg, Alignment.CenterVertically),
    ) {
        Text(
            text = title,
            style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.SemiBold,
            color = MeeshyTheme.tokens.textPrimary,
            textAlign = TextAlign.Center,
            modifier = Modifier.semantics { heading() },
        )
        refused?.let { Text(problemLine(it), style = MaterialTheme.typography.bodySmall, color = MeeshyPalette.Error, textAlign = TextAlign.Center) }
        MeeshyButton(title = stringResource(R.string.kernel_settings_newCode), onClick = { choosing = true }, width = MeeshyButtonWidth.Fill, enabled = !busy)
        MeeshyButton(
            title = stringResource(R.string.kernel_forgot_none),
            onClick = {
                refused = null
                work {
                    when (val removal = forgotten.removeCode()) {
                        KernelOwnCodeRemoval.Removed -> onReset()
                        KernelOwnCodeRemoval.NeedsItsCode -> refused = KernelProblem.CATEGORY_CLOSED
                        is KernelOwnCodeRemoval.Refused -> refused = removal.problem
                    }
                }
            },
            kind = MeeshyButtonKind.Glass,
            width = MeeshyButtonWidth.Fill,
            enabled = !busy,
        )
    }
}

@Composable
private fun codedFolderTitle(folder: KernelCodedFolder): String = when (folder) {
    is KernelCodedFolder.Media -> categoryTitle(folder.category)
    is KernelCodedFolder.Kept -> stringResource(folder.folder.title)
}
