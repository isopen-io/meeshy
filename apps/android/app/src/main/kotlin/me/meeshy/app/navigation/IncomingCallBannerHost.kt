package me.meeshy.app.navigation

import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.app.calls.CallInAppBanner
import me.meeshy.app.calls.CallViewModel

/**
 * La grande bannière de l'appel qui sonne au premier plan (#23185). L'hôte ne décide rien : il relit l'appel vivant,
 * refuse par le [CallViewModel] et remet à la racine ce qui touche la navigation ([onAnswer] décroche et réduit,
 * [onOpen] décroche en plein écran, [onStow] range sans refuser) — la loi des seuils est celle de `CallInAppBannerRule`.
 */
@Composable
internal fun IncomingCallBannerHost(
    callViewModel: CallViewModel,
    shown: Boolean,
    onAnswer: () -> Unit,
    onOpen: () -> Unit,
    onStow: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val state by callViewModel.state.collectAsStateWithLifecycle()
    val peer by callViewModel.peerVisual.collectAsStateWithLifecycle()
    CallInAppBanner(
        visible = shown,
        callerName = state.peerName,
        peerAvatarUrl = peer.avatarUrl,
        isVideo = state.isVideoCall,
        onAnswer = onAnswer,
        onDecline = callViewModel::decline,
        onStow = onStow,
        onOpen = onOpen,
        modifier = modifier.statusBarsPadding(),
    )
}
