package me.meeshy.app.kernel

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.traversalIndex
import androidx.compose.ui.text.font.FontWeight
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.core.kernel.keep.KernelKeepStage
import me.meeshy.core.kernel.kept.KernelKeptSubject
import me.meeshy.core.kernel.service.KernelCategoryMode
import me.meeshy.core.kernel.vault.KernelIncoming
import me.meeshy.core.kernel.vault.KernelLockInfo
import me.meeshy.core.kernel.vault.KernelPhase
import me.meeshy.core.kernel.vault.KernelPhases
import me.meeshy.core.kernel.vault.KernelSeparateFolder
import me.meeshy.core.kernel.vault.KernelVault
import me.meeshy.core.kernel.vault.hasOwnCode
import me.meeshy.feature.kernel.R
import me.meeshy.ui.accessibility.AccessibilityAnnouncer
import me.meeshy.ui.component.chrome.MeeshyBackground
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * G6 — la feuille « Ajouter au Kernel » (#24445, miroir de `KernelKeepSheet` d'iOS) : chaque média se range selon son
 * type, sans question (décision 17 du panneau), et la liste de ce qu'on ajoute se lit sous le code (#26100) ; le parcours du coffre si le Kernel est fermé ([KernelVaultFlow], le
 * même que My Kernel), le pavé de la catégorie si elle a son propre code (N9). Le code validé, la feuille se FERME et la
 * garde continue en arrière-plan ([KernelBackgroundKeep]) : aucun bouton à attendre, un toast vert dit où c'est rangé.
 * La fermer avant, c'est SORTIR du Kernel.
 */
@Composable
fun KernelKeepSheet(onClose: () -> Unit, onCreatePassword: () -> Unit, viewModel: KernelKeepViewModel = hiltViewModel()) {
    KernelSecureWindow()
    val items by viewModel.items.collectAsStateWithLifecycle()
    val subject by viewModel.subject.collectAsStateWithLifecycle()
    if (items.isEmpty() && subject == null) {
        LaunchedEffect(Unit) { onClose() }
        return
    }
    var closed by remember { mutableStateOf(false) }
    val isRecreating = rememberIsRecreating()
    DisposableEffect(viewModel) { onDispose { if (!closed) viewModel.screenLeft(isRecreating()) } }
    val close = {
        if (!closed) {
            closed = true
            viewModel.leave()
            onClose()
        }
    }
    var previewed by remember { mutableStateOf<KernelIncoming?>(null) }
    val focus = LocalFocusManager.current
    val host by viewModel.host.collectAsStateWithLifecycle()
    MeeshyBackground {
        Column(modifier = Modifier.fillMaxSize().statusBarsPadding().hiddenBehind(previewed != null)) {
            KernelKeepTopBar(onClose = close)
            KernelKeepLayout(
                items = items,
                subject = subject,
                vault = (host as? KernelHost.Ready)?.vault,
                onPreview = {
                    focus.clearFocus()
                    previewed = it
                },
                onRemove = { if (viewModel.remove(it)) close() },
            ) {
                when (val current = host) {
                    KernelHost.Probing -> KernelLoading(stringResource(R.string.kernel_loading))
                    KernelHost.Unavailable -> KernelMessage(stringResource(R.string.kernel_unavailable))
                    is KernelHost.Ready -> KernelKeepContent(
                        current.vault,
                        items,
                        viewModel,
                        onKept = { closed = true; onClose() },
                        createPassword = onCreatePassword,
                        leave = close,
                    )
                }
            }
        }
        previewed?.let { item ->
            KernelViewer(item.clientItemId, item.name, item.mimeType, read = { item.readPlain() }, onClose = { previewed = null })
        }
    }
}

/** Sous l'aperçu, la feuille reste composée — le code tapé y attend — mais un lecteur d'écran ne la parcourt plus. */
internal fun Modifier.hiddenBehind(preview: Boolean): Modifier = if (preview) clearAndSetSemantics {} else this

/**
 * À l'œil, le code d'abord, à la hauteur qu'il lui faut ; la liste juste dessous, avec le reste et jamais moins que
 * [keepListFloor]. Un lien ou un message dit où il va : il se lit en entier, sans prendre plus de la moitié de la feuille.
 * À l'oreille, l'inverse : un lecteur d'écran dit ce qu'on ajoute, puis demande le code (comme `accessibilitySortPriority`, iOS).
 */
@Composable
internal fun KernelKeepLayout(
    items: List<KernelIncoming>,
    subject: KernelKeptSubject?,
    vault: KernelVault?,
    onPreview: (KernelIncoming) -> Unit,
    onRemove: (KernelIncoming) -> Unit,
    code: @Composable () -> Unit,
) {
    val floor = keepListFloor(items)
    BoxWithConstraints(modifier = Modifier.fillMaxSize().navigationBarsPadding()) {
        val half = maxHeight / 2
        val codeHeight = maxOf(maxHeight - floor, half)
        Column(modifier = Modifier.semantics { isTraversalGroup = true }) {
            val room = if (subject == null) Modifier.heightIn(max = codeHeight) else Modifier.weight(1f, fill = false)
            Box(modifier = room.heardAt(CODE_TURN)) {
                CompositionLocalProvider(LocalKernelReadsFirst provides rememberScreenReaderListens(), content = code)
            }
            val whole = Modifier.heightIn(max = half).heardAt(ADDED_TURN).verticalScroll(rememberScrollState())
            when (subject) {
                is KernelKeptSubject.Link -> Box(modifier = whole) { KernelKeepLink(subject.mark) }
                is KernelKeptSubject.Message -> Box(modifier = whole) { KeepMessage(subject, vault) }
                null -> KernelKeepList(items, onPreview, onRemove, modifier = Modifier.weight(1f).heardAt(ADDED_TURN))
            }
        }
    }
}

private const val ADDED_TURN = 0f
private const val CODE_TURN = 1f

/** Lu d'un bloc, à ce rang. */
private fun Modifier.heardAt(turn: Float): Modifier = semantics {
    isTraversalGroup = true
    traversalIndex = turn
}

@Composable
private fun rememberScreenReaderListens(): Boolean {
    val view = LocalView.current
    return remember(view) { AccessibilityAnnouncer.forView(view).isListening }
}

/** Le dossier d'un fichier du message peut avoir son propre code : gardé dans un message, c'est celui du Kernel qui l'ouvre. */
@Composable
private fun KeepMessage(message: KernelKeptSubject.Message, vault: KernelVault?) {
    if (vault == null) return KernelKeepMessage(message, hasOwnCode = false)
    val state by vault.state.collectAsStateWithLifecycle()
    // Les messages à part ont leur propre code : dire que celui du Kernel les ouvre serait faux (#26896).
    val isApart = state.status?.hasOwnCode(KernelSeparateFolder.MESSAGES) == true
    KernelKeepMessage(message, hasOwnCode = !isApart && state.status?.categories.orEmpty().any { it.mode == KernelCategoryMode.OWN_CODE && it.category in message.categories })
}

@Composable
private fun KernelKeepContent(vault: KernelVault, items: List<KernelIncoming>, viewModel: KernelKeepViewModel, onKept: () -> Unit, createPassword: () -> Unit, leave: () -> Unit) {
    val state by vault.state.collectAsStateWithLifecycle()
    var settingUp by remember { mutableStateOf(vault.setup.inProgress) }
    val stage = KernelKeepStage.resolve(state.phase == KernelPhase.Open, settingUp, items.map { it.category }) { it in state.openedCategories }
    LaunchedEffect(stage) {
        if (!KernelKeepStage.handsOff(stage, viewModel.isHandedOff)) return@LaunchedEffect
        if (viewModel.handOff()) onKept()
    }
    val flow = remember(viewModel) {
        KernelFlowActions(
            create = viewModel::create,
            unlock = { attempt -> viewModel.unlock(attempt.code, null, attempt.lastTryAccepted) },
            destroy = viewModel::destroy,
            createPassword = createPassword,
            pauseElapsed = viewModel::pauseElapsed,
            retry = viewModel::retry,
            leave = leave,
            accountHasPassword = viewModel::accountHasPassword,
        )
    }
    when (stage) {
        KernelKeepStage.Vault -> KernelVaultFlow(vault, state, settingUp, onSettingUp = { settingUp = it }, actions = flow, padModifier = Modifier.fillMaxWidth()) {
            KernelLoading(stringResource(R.string.kernel_loading))
        }
        is KernelKeepStage.CategoryCode -> key(stage.category) { KernelUnlockGate(
            info = state.status?.takeIf { it.countsCode(stage.category.name) }?.let(KernelPhases::lockInfo) ?: KernelLockInfo.UNCOUNTED,
            statusReads = state.statusReads,
            isWorking = state.isWorking,
            createdWhileLeaving = state.createdWhileLeaving,
            creationUnconfirmed = state.creationUnconfirmed,
            onUnlock = { attempt -> viewModel.unlock(attempt.code, stage.category, attempt.lastTryAccepted) },
            onCancel = leave,
            door = state.door,
            category = stage.category,
            padModifier = Modifier.fillMaxWidth(),
            onShown = vault::codePadShown,
            now = vault::now,
        ) }
        KernelKeepStage.Keep -> KernelLoading(stringResource(R.string.kernel_loading))
    }
}

@Composable
private fun KernelKeepTopBar(onClose: () -> Unit) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
        modifier = Modifier.fillMaxWidth().padding(start = MeeshySpacing.lg, end = MeeshySpacing.xs),
    ) {
        Text(
            text = stringResource(R.string.kernel_keep_action),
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
