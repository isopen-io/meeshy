package me.meeshy.app.navigation

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import me.meeshy.app.calls.CallHeaderNamesViewModel
import me.meeshy.app.calls.CallPill
import me.meeshy.app.calls.CallScreenShareViewModel
import me.meeshy.app.calls.CallStatus
import me.meeshy.app.calls.CallViewModel
import me.meeshy.app.calls.VideoRenderer
import me.meeshy.app.calls.rememberCallHeaderNames
import me.meeshy.sdk.model.call.CallReducedFrame
import me.meeshy.sdk.model.call.screenshare.CallScreenSharePhase

/**
 * La pastille d'appel reduit : seule a lire l'etat VIVANT (chrono compris), elle seule se recompose chaque seconde.
 * Sortie de `MeeshyApp.kt` (#23185) pour tenir son budget de lignes (`NavGraphRouteSetTest`).
 */
@Composable
internal fun MinimizedCallPill(
    callViewModel: CallViewModel,
    navController: NavHostController,
    modifier: Modifier = Modifier,
    onCollapse: (() -> Unit)? = null,
    onRingingTap: (() -> Unit)? = null,
    screenShare: CallScreenShareViewModel = hiltViewModel(),
    namesSource: CallHeaderNamesViewModel = hiltViewModel(),
) {
    val headerNames by rememberCallHeaderNames(callViewModel.activeConfig.conversationId, namesSource)
    val callState by callViewModel.state.collectAsStateWithLifecycle()
    val callPeerVisual by callViewModel.peerVisual.collectAsStateWithLifecycle()
    val share by screenShare.state.collectAsStateWithLifecycle()
    val remote by callViewModel.remoteVideoTracks.collectAsStateWithLifecycle(initialValue = null)
    // #24160 — la vidéo de l'autre à la place de son avatar, sous la même loi que la vignette (#24128).
    val track = remote?.takeIf {
        CallReducedFrame.showsPeerVideo(callState.isVideoCall, callState.isPeerCameraOff, callState.isPeerScreenSharing)
    }
    CallPill(
        state = callState,
        peerAvatarUrl = callPeerVisual.avatarUrl,
        peerUserId = callViewModel.activeConfig.peerId,
        names = headerNames,
        onClick = {
            // #23185 — un appel rangé qui sonne rend sa bannière ; un appel vivant (ou une pastille sans bannière à rendre,
            // celle des visionneuses) rouvre l'écran plein.
            val ringingTap = onRingingTap.takeIf { callState.status == CallStatus.INCOMING }
            if (ringingTap != null) {
                ringingTap()
            } else {
                navController.navigate(CallRoute.reopen(callViewModel.activeConfig)) {
                    launchSingleTop = true
                }
            }
        },
        onToggleMute = callViewModel::toggleMute,
        onToggleSpeaker = callViewModel::toggleSpeaker,
        onHangUp = if (callState.status == CallStatus.INCOMING) callViewModel::decline else callViewModel::hangUp,
        modifier = modifier,
        isScreenSharing = share.phase == CallScreenSharePhase.Sharing,
        onStopScreenShare = screenShare::stop,
        reduceMotion = FeedOverlayTransition.reduceMotion,
        onCollapse = onCollapse,
        peerVideo = track?.let { live ->
            { slot -> VideoRenderer(track = live, eglContext = callViewModel.eglBaseContext, modifier = slot, overlay = true) }
        },
    )
}
