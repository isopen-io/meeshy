package me.meeshy.app.kernel

import androidx.compose.animation.AnimatedContent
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
import me.meeshy.core.kernel.kept.KernelKeptLink
import me.meeshy.core.kernel.kept.KernelKeptOrigin
import me.meeshy.core.kernel.screen.KernelSettingsPage
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelFeed
import me.meeshy.core.kernel.vault.KernelLibraryState
import me.meeshy.core.kernel.vault.KernelLockInfo
import me.meeshy.core.kernel.vault.KernelPhase
import me.meeshy.core.kernel.vault.KernelPhases
import me.meeshy.core.kernel.vault.KernelVault
import me.meeshy.core.kernel.vault.KernelVaultState
import me.meeshy.feature.kernel.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.chrome.MeeshyBackground
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

private const val HOME_STATE = "kernel-home"

/** Aucun échec : la porte d'un dossier ne dit rien de plus que son code. */
internal val NO_FAILURE = KernelLockInfo(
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
fun KernelScreen(
    onClose: () -> Unit,
    onCreatePassword: () -> Unit,
    onOpenLink: (KernelKeptLink.Target) -> Unit = {},
    onOpenConversation: (KernelKeptOrigin) -> Unit = {},
    viewModel: KernelViewModel = hiltViewModel(),
) {
    KernelSecureWindow()
    var closed by remember { mutableStateOf(false) }
    val isRecreating = rememberIsRecreating()
    DisposableEffect(viewModel) { onDispose { if (!closed) viewModel.screenLeft(isRecreating()) } }
    val host by viewModel.host.collectAsStateWithLifecycle()
    val leave = {
        closed = true
        viewModel.leave()
        onClose()
    }
    val openLink: (KernelKeptLink.Target) -> Unit = {
        closed = true
        viewModel.leaveTo { onOpenLink(it) }
    }
    val openConversation: (KernelKeptOrigin) -> Unit = {
        closed = true
        viewModel.leaveTo { onOpenConversation(it) }
    }
    MeeshyBackground {
        Column(modifier = Modifier.fillMaxSize().statusBarsPadding()) {
            KernelTopBar(onClose = leave)
            Box(modifier = Modifier.weight(1f)) {
                when (val current = host) {
                    KernelHost.Probing -> KernelLoading(stringResource(R.string.kernel_loading))
                    KernelHost.Unavailable -> KernelMessage(stringResource(R.string.kernel_unavailable))
                    is KernelHost.Ready -> KernelVaultContent(current.vault, viewModel, leave, onCreatePassword, openLink = openLink, openConversation = openConversation)
                }
            }
        }
    }
}

@Composable
internal fun KernelVaultContent(
    vault: KernelVault,
    viewModel: KernelViewModel,
    leave: () -> Unit,
    createPassword: () -> Unit,
    pick: KernelPick? = null,
    openLink: (KernelKeptLink.Target) -> Unit = {},
    openConversation: (KernelKeptOrigin) -> Unit = {},
) {
    val state by vault.state.collectAsStateWithLifecycle()
    val library by vault.library.state.collectAsStateWithLifecycle()
    val kept by vault.kept.state.collectAsStateWithLifecycle()
    var settingUp by remember { mutableStateOf(false) }
    var settings by remember { mutableStateOf<KernelSettingsPage?>(null) }
    val homeState = rememberSaveableStateHolder()
    val thumbnails = remember(state.epoch) { KernelThumbnails() }
    val bookmarks = remember(state.epoch) { viewModel.liveBookmarks() }
    KernelThumbnailRetention(thumbnails, state.openedCategories, library)
    LaunchedEffect(state.phase) {
        if (state.phase != KernelPhase.Open) {
            settings = null
            homeState.removeState(HOME_STATE)
        }
    }
    val flow = remember(viewModel) {
        KernelFlowActions(
            create = viewModel::create,
            unlock = { attempt -> viewModel.unlock(attempt, category = null) },
            destroy = viewModel::destroy,
            createPassword = createPassword,
            pauseElapsed = viewModel::pauseElapsed,
            retry = viewModel::retry,
            leave = leave,
            accountHasPassword = viewModel::accountHasPassword,
        )
    }
    KernelVaultFlow(vault, state, settingUp, onSettingUp = { settingUp = it }, actions = flow) { requestDestroy ->
        val facts = homeFacts(vault, state, library).copy(kept = KernelHomeKept(kept, bookmarks).takeIf { vault.kept.isAvailable })
        val actions = remember(viewModel, vault) {
            KernelHomeActions(
                decodeEverything = viewModel::decodeEverything,
                read = { entry, progress -> viewModel.content(entry, progress) },
                unlockCategory = viewModel::unlock,
                delete = { viewModel.delete(it) },
                discardUnreadable = viewModel::discardUnreadable,
                categoryEntered = viewModel::categoryEntered,
                categoryLeft = viewModel::categoryLeft,
                codePadShown = vault::codePadShown,
                openSettings = { settings = KernelSettingsPage.Main },
                exit = leave,
                kept = KernelKeptActions(
                    reload = viewModel::reloadKept,
                    loadMore = viewModel::loadMoreKept,
                    delete = { viewModel.deleteKept(it) },
                    open = viewModel::openKept,
                    bytes = viewModel::keptBytes,
                    languages = viewModel::readerLanguages,
                    chats = viewModel::chats,
                    openConversation = openConversation,
                ),
                openLink = openLink,
            )
        }
        val settingsActions = remember(viewModel, requestDestroy) {
            KernelSettingsActions(
                changeVaultCode = viewModel::changeVaultCode,
                setOwnCode = viewModel::setOwnCode,
                removeOwnCode = viewModel::removeOwnCode,
                attempts = viewModel::attempts,
                requestDestroy = requestDestroy,
                setCodeOnAdd = viewModel::setCodeOnAdd,
                setAlertPosition = viewModel::setAlertPosition,
            )
        }
        val reduce = LocalReduceMotion.current
        AnimatedContent(
            targetState = settings,
            contentKey = { it == null },
            transitionSpec = { kernelPageTransform(reduce, deeper = targetState != null) },
            label = "kernel-home-settings",
            modifier = Modifier.fillMaxSize(),
        ) { page ->
            if (page == null) {
                homeState.SaveableStateProvider(HOME_STATE) { KernelHome(facts, thumbnails, actions, pick) }
            } else {
                KernelSettings(
                    page = page,
                    facts = KernelSettingsFacts(
                        modes = KernelCategory.entries.associateWith(vault::mode),
                        isWorking = state.isWorking,
                        problem = state.lastError,
                        codeOnAdd = vault.deposits.requiresCode.takeIf { vault.deposits.isAvailable },
                        alertPosition = state.status?.alertPosition,
                        codeKind = state.status?.codeKind,
                    ),
                    actions = settingsActions,
                    onPage = { next -> settings = next?.takeIf { vault.isOpen } },
                )
            }
        }
    }
}

private fun homeFacts(vault: KernelVault, state: KernelVaultState, library: KernelLibraryState): KernelHomeFacts {
    val opened = state.openedCategories
    return KernelHomeFacts(
        library = library,
        readable = opened,
        recentFolders = KernelFeed.recentFolders({ it in opened }, vault::mode),
        decodeKey = KernelCategory.entries.joinToString("|") { "${vault.servedCount(it)}.${it in opened}.${vault.mode(it)}" },
        lockInfo = state.status?.let(KernelPhases::lockInfo) ?: NO_FAILURE,
        isWorking = state.isWorking,
        statusReads = state.statusReads,
        discardable = KernelCategory.entries.filterTo(HashSet()) { vault.library.discardable(it).isNotEmpty() },
        door = state.door,
    )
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
