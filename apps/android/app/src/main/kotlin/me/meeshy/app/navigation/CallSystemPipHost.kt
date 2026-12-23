package me.meeshy.app.navigation

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.app.calls.CallPictureInPictureViewModel
import me.meeshy.app.calls.CallSystemPipSurface
import me.meeshy.app.calls.CallViewModel
import me.meeshy.app.calls.VideoRenderer
import me.meeshy.sdk.model.call.CallPictureInPictureContent
import me.meeshy.sdk.model.call.CallPictureInPicturePolicy
import me.meeshy.sdk.model.call.CallReducedFrame

/**
 * #24156 — la fenêtre flottante système montre l'activité entière : hors de l'écran d'appel vidéo (qui la compose déjà),
 * l'appel la couvre — la vidéo de l'autre, sinon sa carte (avatar, nom, durée), audio compris.
 */
@Composable
internal fun CallSystemPipHost(callViewModel: CallViewModel, onCallScreen: Boolean) {
    val pipViewModel: CallPictureInPictureViewModel = rememberActivityViewModel()
    val inPip by pipViewModel.inPip.collectAsStateWithLifecycle()
    if (!inPip) return
    val state by callViewModel.state.collectAsStateWithLifecycle()
    if (onCallScreen && state.isVideoCall) return
    val peer by callViewModel.peerVisual.collectAsStateWithLifecycle()
    val remote by callViewModel.remoteVideoTracks.collectAsStateWithLifecycle(initialValue = null)
    val track = remote
    val content = CallPictureInPicturePolicy.content(
        hasRemoteVideoTrack = track != null,
        isRemoteVideoEnabled = CallReducedFrame.showsPeerVideo(
            isVideoCall = state.isVideoCall,
            isPeerCameraOff = state.isPeerCameraOff,
            isPeerScreenSharing = state.isPeerScreenSharing,
        ),
    )
    CallSystemPipSurface(
        state = state,
        peerAvatarUrl = peer.avatarUrl,
        peerUserId = callViewModel.activeConfig.peerId,
        video = track?.takeIf { content == CallPictureInPictureContent.RemoteVideo }?.let { live ->
            { modifier -> VideoRenderer(track = live, eglContext = callViewModel.eglBaseContext, modifier = modifier, overlay = true) }
        },
    )
}
