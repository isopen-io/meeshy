package me.meeshy.app.kernel

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.core.kernel.kept.KernelKeptOrigin
import me.meeshy.core.kernel.vault.KernelPickEvent
import me.meeshy.feature.kernel.R
import me.meeshy.sdk.model.MAX_POST_MEDIA

/** Ce qu'un envoi emporte du Kernel au plus, comme la sélection de médias du panneau d'iOS. */
internal const val KERNEL_PICK_CAP = MAX_POST_MEDIA

/**
 * My Kernel dans l'onglet du panneau d'ajout (#24444), miroir de `MyKernelPage` d'iOS : le même coffre que [KernelScreen],
 * ouvert pour CHOISIR. Il n'est composé que tant qu'il est [current] : changer d'onglet, fermer le panneau ou « Sortir »
 * efface les clés et révoque la session sur-le-champ, et l'onglet redemande son code au retour. [accent] teinte le pavé.
 */
@Composable
fun KernelPanelPage(
    current: Boolean,
    accent: Color,
    onLeave: () -> Unit,
    onPick: (KernelPickEvent) -> Unit,
    onCreatePassword: () -> Unit,
    onOpenConversation: (KernelKeptOrigin) -> Unit = {},
    viewModel: KernelViewModel = hiltViewModel(),
) {
    if (!current) return
    KernelSecureWindow()
    val isRecreating = rememberIsRecreating()
    DisposableEffect(viewModel) { onDispose { viewModel.screenLeft(isRecreating()) } }
    CompositionLocalProvider(LocalKernelHostTint provides accent) { KernelPanelContent(onLeave, onPick, onCreatePassword, onOpenConversation, viewModel) }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun KernelPanelContent(
    onLeave: () -> Unit,
    onPick: (KernelPickEvent) -> Unit,
    onCreatePassword: () -> Unit,
    onOpenConversation: (KernelKeptOrigin) -> Unit,
    viewModel: KernelViewModel,
) {
    val host by viewModel.host.collectAsStateWithLifecycle()
    val deliver by rememberUpdatedState(onPick)
    val returnToPanel by rememberUpdatedState(onLeave)
    val goToChats by rememberUpdatedState(onOpenConversation)
    val leave = remember(viewModel) {
        {
            viewModel.leave()
            returnToPanel()
        }
    }
    val names by rememberUpdatedState(rememberKernelShownNames())
    val pick = remember(viewModel) {
        KernelPick(KERNEL_PICK_CAP) { entries, decoded -> viewModel.send(entries, decoded, names::of) { event -> deliver(event) } }
    }
    // Le panneau pose déjà ses onglets au-dessus de la barre de navigation.
    Box(modifier = Modifier.fillMaxSize().consumeWindowInsets(WindowInsets.navigationBars)) {
        when (val shown = host) {
            KernelHost.Probing -> KernelLoading(stringResource(R.string.kernel_loading))
            KernelHost.Unavailable -> KernelMessage(stringResource(R.string.kernel_unavailable))
            is KernelHost.Ready -> KernelVaultContent(
                shown.vault,
                viewModel,
                leave,
                onCreatePassword,
                pick,
                KernelExits(conversation = { viewModel.leaveTo { goToChats(it) } }),
            )
        }
    }
}
