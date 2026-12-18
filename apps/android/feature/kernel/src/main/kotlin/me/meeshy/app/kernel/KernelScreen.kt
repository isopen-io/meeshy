package me.meeshy.app.kernel

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import me.meeshy.core.kernel.screen.KernelRootLaw
import me.meeshy.core.kernel.screen.KernelSettingsPage
import me.meeshy.core.kernel.screen.KernelUnlockLaw
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelCreateOutcome
import me.meeshy.core.kernel.vault.KernelFeed
import me.meeshy.core.kernel.vault.KernelLockInfo
import me.meeshy.core.kernel.vault.KernelPhase
import me.meeshy.core.kernel.vault.KernelPhases
import me.meeshy.core.kernel.vault.KernelVault
import me.meeshy.feature.kernel.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.chrome.MeeshyBackground
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.meeshyContentTransform
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

private const val HOME_STATE = "kernel-home"

private val NO_FAILURE = KernelLockInfo(
    failures = 0,
    attemptsBeforeNextConsequence = 0,
    nextConsequenceIsDestroy = false,
    nextPauseMs = 0,
    nextFailureDestroys = false,
)

/**
 * My Kernel (#23850), miroir de `KernelRootView` d'iOS : rend la phase courante du coffre. Le quitter, c'est SORTIR —
 * les clés s'effacent sur-le-champ et la session est révoquée ([KernelViewModel.leave]). La croix sort ; la feuille
 * dépilée sort aussi ([KernelViewModel.onCleared]) ; une recréation de l'activité, que le ViewModel traverse, sort et
 * relit la porte ([KernelViewModel.screenLeft]). L'app en arrière-plan sort par le modèle.
 * La fenêtre est protégée des captures tant qu'il est à l'écran ([KernelSecureWindow]).
 */
@Composable
fun KernelScreen(onClose: () -> Unit, viewModel: KernelViewModel = hiltViewModel()) {
    KernelSecureWindow()
    var closed by remember { mutableStateOf(false) }
    DisposableEffect(viewModel) { onDispose { if (!closed) viewModel.screenLeft() } }
    val host by viewModel.host.collectAsStateWithLifecycle()
    val leave = {
        closed = true
        viewModel.leave()
        onClose()
    }
    MeeshyBackground {
        Column(modifier = Modifier.fillMaxSize().statusBarsPadding()) {
            KernelTopBar(onClose = leave)
            Box(modifier = Modifier.weight(1f)) {
                when (val current = host) {
                    KernelHost.Probing -> KernelLoading(stringResource(R.string.kernel_loading))
                    KernelHost.Unavailable -> KernelMessage(stringResource(R.string.kernel_unavailable))
                    is KernelHost.Ready -> KernelVaultContent(current.vault, viewModel, leave)
                }
            }
        }
    }
}

@Composable
private fun KernelVaultContent(vault: KernelVault, viewModel: KernelViewModel, leave: () -> Unit) {
    val scope = rememberCoroutineScope()
    val state by vault.state.collectAsStateWithLifecycle()
    val library by vault.library.state.collectAsStateWithLifecycle()
    var settingUp by rememberSaveable { mutableStateOf(false) }
    var destroying by remember { mutableStateOf(false) }
    var settings by remember { mutableStateOf<KernelSettingsPage?>(null) }
    val homeState = rememberSaveableStateHolder()
    val thumbnails = remember(state.epoch) { KernelThumbnails() }
    DisposableEffect(thumbnails) { onDispose { thumbnails.clear() } }
    LaunchedEffect(thumbnails, state.openedCategories) { thumbnails.retain(state.openedCategories) }
    LaunchedEffect(state.phase) {
        if (state.phase != KernelPhase.Open) {
            settings = null
            homeState.removeState(HOME_STATE)
        }
    }

    // UN seul hôte de la destruction (N14), qu'on la demande de la pause ou des réglages : hissé au-dessus de la phase,
    // il reste composé quand la destruction referme le coffre (Open → Loading → Destroyed) — relecture de la PR #24478.
    if (destroying) {
        KernelDestroyConfirm(
            isWorking = state.isWorking,
            problem = state.lastError,
            onDestroy = viewModel::destroy,
            onClose = { destroying = false },
        )
        return
    }
    if (KernelRootLaw.showsSetup(state.phase, settingUp)) {
        KernelSetup(
            onCreate = { code ->
                viewModel.create(code).also { if (it != KernelCreateOutcome.FAILED) settingUp = false }
            },
            onClose = leave,
        )
        return
    }
    when (val phase = state.phase) {
        KernelPhase.Loading, KernelPhase.Intro -> KernelLoading(stringResource(R.string.kernel_loading))
        KernelPhase.Unavailable -> KernelMessage(stringResource(R.string.kernel_unavailable))
        is KernelPhase.Failed -> KernelMessage(problemLine(phase.problem), onRetry = viewModel::retry)
        is KernelPhase.Locked -> KernelUnlockGate(
            info = phase.info,
            statusReads = state.statusReads,
            isWorking = state.isWorking,
            createdWhileLeaving = state.createdWhileLeaving,
            creationUnconfirmed = state.creationUnconfirmed,
            onUnlock = { code -> viewModel.unlock(code, null, KernelUnlockLaw.warmsRecents(null)) },
            onCancel = leave,
        )
        is KernelPhase.PausedUntil -> KernelLockout(
            untilEpochMs = phase.untilEpochMs,
            failures = phase.failures,
            onElapsed = { scope.launch { viewModel.refresh() } },
            onDestroyRequest = { destroying = true },
        )
        is KernelPhase.Destroyed -> KernelDestroyed(phase.atEpochMs, phase.byFailures, onRecreate = { settingUp = true })
        KernelPhase.Open -> {
            val opened = state.openedCategories
            val facts = KernelHomeFacts(
                library = library,
                readable = opened,
                recentFolders = KernelFeed.recentFolders({ it in opened }, vault::mode),
                decodeKey = KernelCategory.entries.joinToString("|") { "${vault.servedCount(it)}.${it in opened}.${vault.mode(it)}" },
                lockInfo = state.status?.let(KernelPhases::lockInfo) ?: NO_FAILURE,
                isWorking = state.isWorking,
                statusReads = state.statusReads,
            )
            val actions = remember(viewModel) {
                KernelHomeActions(
                    decodeEverything = viewModel::decodeEverything,
                    read = { entry, progress -> viewModel.content(entry, progress) },
                    unlockCategory = { code, category -> viewModel.unlock(code, category, KernelUnlockLaw.warmsRecents(category)) },
                    delete = { viewModel.delete(it) },
                    categoryEntered = viewModel::categoryEntered,
                    categoryLeft = viewModel::categoryLeft,
                    openSettings = { settings = KernelSettingsPage.Main },
                    exit = leave,
                )
            }
            val settingsActions = remember(viewModel) {
                KernelSettingsActions(
                    changeVaultCode = viewModel::changeVaultCode,
                    setOwnCode = viewModel::setOwnCode,
                    removeOwnCode = viewModel::removeOwnCode,
                    attempts = viewModel::attempts,
                    requestDestroy = { destroying = true },
                )
            }
            val reduce = LocalReduceMotion.current
            AnimatedContent(
                targetState = settings,
                contentKey = { it == null },
                transitionSpec = {
                    val sign = if (targetState != null) 1 else -1
                    meeshyContentTransform(
                        reduce,
                        slideInHorizontally(MeeshyMotion.springDefault()) { sign * it } togetherWith
                            slideOutHorizontally(MeeshyMotion.springDefault()) { -sign * it / 3 },
                    )
                },
                label = "kernel-home-settings",
                modifier = Modifier.fillMaxSize(),
            ) { page ->
                if (page == null) {
                    homeState.SaveableStateProvider(HOME_STATE) { KernelHome(facts, thumbnails, actions) }
                } else {
                    KernelSettings(
                        page = page,
                        facts = KernelSettingsFacts(
                            modes = KernelCategory.entries.associateWith(vault::mode),
                            isWorking = state.isWorking,
                            problem = state.lastError,
                        ),
                        actions = settingsActions,
                        onPage = { next -> settings = next?.takeIf { vault.isOpen } },
                    )
                }
            }
        }
    }
}

@Composable
private fun KernelTopBar(onClose: () -> Unit) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
        modifier = Modifier.fillMaxWidth().padding(start = MeeshySpacing.lg, end = MeeshySpacing.xs),
    ) {
        Text(
            text = stringResource(R.string.kernel_title),
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.SemiBold,
            color = MeeshyTheme.tokens.textPrimary,
            modifier = Modifier.semantics { heading() },
        )
        IconButton(onClick = onClose) {
            Icon(MeeshyIcons.Close, contentDescription = stringResource(R.string.kernel_close), tint = MeeshyTheme.tokens.textPrimary)
        }
    }
}

@Composable
internal fun KernelLoading(label: String) {
    Column(
        modifier = Modifier.fillMaxSize(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md, Alignment.CenterVertically),
    ) {
        CircularProgressIndicator(color = MeeshyTheme.tokens.textSecondary)
        Text(text = label, style = MaterialTheme.typography.bodyMedium, color = MeeshyTheme.tokens.textSecondary)
    }
}
