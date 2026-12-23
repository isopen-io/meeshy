package me.meeshy.app.kernel

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.core.kernel.keep.KernelKeepStage
import me.meeshy.core.kernel.vault.KernelIncoming
import me.meeshy.core.kernel.vault.KernelPhase
import me.meeshy.core.kernel.vault.KernelPhases
import me.meeshy.core.kernel.vault.KernelVault
import me.meeshy.feature.kernel.R
import me.meeshy.ui.component.chrome.MeeshyBackground
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

private val HEADER_TILE = 56.dp

/**
 * G6 — la feuille « Ajouter au Kernel » (#24445, miroir de `KernelKeepSheet` d'iOS) : chaque média se range selon son
 * type, sans question (décision 17 du panneau) ; le parcours du coffre si le Kernel est fermé ([KernelVaultFlow], le
 * même que My Kernel), le pavé de la catégorie si elle a son propre code (N9). Le code validé, la feuille se FERME et la
 * garde continue en arrière-plan ([KernelBackgroundKeep]) : aucun bouton à attendre, un toast vert dit où c'est rangé.
 * La fermer avant, c'est SORTIR du Kernel.
 */
@Composable
fun KernelKeepSheet(onClose: () -> Unit, onCreatePassword: () -> Unit, viewModel: KernelKeepViewModel = hiltViewModel()) {
    KernelSecureWindow()
    val items = viewModel.items
    if (items.isEmpty()) {
        LaunchedEffect(Unit) { onClose() }
        return
    }
    var closed by remember { mutableStateOf(false) }
    DisposableEffect(viewModel) { onDispose { if (!closed) viewModel.screenLeft() } }
    val close = {
        closed = true
        viewModel.leave()
        onClose()
    }
    val host by viewModel.host.collectAsStateWithLifecycle()
    MeeshyBackground {
        Column(modifier = Modifier.fillMaxSize().statusBarsPadding()) {
            KernelKeepTopBar(onClose = close)
            KernelKeepHeader(items)
            Box(modifier = Modifier.weight(1f)) {
                when (val current = host) {
                    KernelHost.Probing -> KernelLoading(stringResource(R.string.kernel_loading))
                    KernelHost.Unavailable -> KernelMessage(stringResource(R.string.kernel_unavailable))
                    is KernelHost.Ready -> KernelKeepContent(
                        current.vault,
                        viewModel,
                        onKept = { closed = true; onClose() },
                        createPassword = onCreatePassword,
                        leave = close,
                    )
                }
            }
        }
    }
}

@Composable
private fun KernelKeepContent(vault: KernelVault, viewModel: KernelKeepViewModel, onKept: () -> Unit, createPassword: () -> Unit, leave: () -> Unit) {
    val state by vault.state.collectAsStateWithLifecycle()
    var settingUp by rememberSaveable { mutableStateOf(false) }
    val stage = KernelKeepStage.resolve(state.phase == KernelPhase.Open, settingUp, viewModel.pending) { it in state.openedCategories }
    LaunchedEffect(stage) {
        if (!KernelKeepStage.handsOff(stage, viewModel.isHandedOff)) return@LaunchedEffect
        viewModel.handOff()
        onKept()
    }
    val flow = remember(viewModel) {
        KernelFlowActions(
            create = viewModel::create,
            unlock = { code -> viewModel.unlock(code, null) },
            destroy = viewModel::destroy,
            createPassword = createPassword,
            pauseElapsed = viewModel::pauseElapsed,
            retry = viewModel::retry,
            leave = leave,
        )
    }
    when (stage) {
        KernelKeepStage.Vault -> KernelVaultFlow(vault, state, settingUp, onSettingUp = { settingUp = it }, actions = flow) {
            KernelLoading(stringResource(R.string.kernel_loading))
        }
        is KernelKeepStage.CategoryCode -> KernelUnlockGate(
            info = state.status?.let(KernelPhases::lockInfo) ?: NO_FAILURE,
            statusReads = state.statusReads,
            isWorking = state.isWorking,
            createdWhileLeaving = state.createdWhileLeaving,
            creationUnconfirmed = state.creationUnconfirmed,
            onUnlock = { code -> viewModel.unlock(code, stage.category) },
            onCancel = leave,
            category = stage.category,
        )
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

/** Ce qu'on garde — le nom d'un média, ou leur nombre — et où il se range : la catégorie se déduit, on ne la demande pas. */
@Composable
private fun KernelKeepHeader(items: List<KernelIncoming>) {
    val single = items.singleOrNull()
    Column(
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        modifier = Modifier.fillMaxWidth().padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.sm),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .size(HEADER_TILE)
                    .background(MeeshyTheme.tokens.surfaceFill, RoundedCornerShape(MeeshyRadius.md)),
            ) {
                Icon(categoryIcon(items.first().category), contentDescription = null, tint = MeeshyPalette.Indigo400)
            }
            Text(
                text = single?.name ?: stringResource(R.string.kernel_keep_mediaCount, items.size),
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.Medium,
                color = MeeshyTheme.tokens.textPrimary,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Text(
            text = single?.let { stringResource(R.string.kernel_keep_filedIn, categoryTitle(it.category)) }
                ?: stringResource(R.string.kernel_keep_filedByType),
            style = MaterialTheme.typography.bodySmall,
            color = MeeshyTheme.tokens.textSecondary,
        )
    }
}
