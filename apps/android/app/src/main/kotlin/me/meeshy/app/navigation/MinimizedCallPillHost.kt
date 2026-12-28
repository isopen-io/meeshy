package me.meeshy.app.navigation

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredWidth
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import me.meeshy.app.calls.CallBannerAnswerHandoff
import me.meeshy.app.calls.CallPillPresenter
import me.meeshy.app.calls.CallPillPull
import me.meeshy.app.calls.CallPulledFace
import me.meeshy.app.calls.CallVignette
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import me.meeshy.sdk.model.call.CallBannerAnswerMorph
import me.meeshy.sdk.model.call.CallReducedForm
import me.meeshy.sdk.model.call.CallReducedShape
import me.meeshy.app.calls.CallScreenShareViewModel
import me.meeshy.app.calls.CallViewModel
import me.meeshy.app.calls.CallHeaderNamesViewModel
import me.meeshy.app.calls.CallVignetteFarewell
import me.meeshy.app.calls.CallVignetteLayer
import me.meeshy.app.calls.CallVignettePeerVideo
import me.meeshy.app.calls.VideoRenderer
import me.meeshy.app.calls.rememberCallHeaderNames
import androidx.hilt.navigation.compose.hiltViewModel
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.sdk.model.call.CallVignetteTier
import me.meeshy.sdk.model.call.screenshare.CallScreenSharePhase

/**
 * L'appel réduit en haut de l'application (#17767) : la pastille n'apparaît ni ne disparaît d'un coup, elle arrive et
 * repart par le fondu et l'échelle courts de [CallCapsuleTransitions], pendant que l'appel plein écran se contracte ou se
 * redéploie. Un toucher reconstruit la route CALL depuis la configuration vivante ; le [callViewModel] de l'activité est
 * repris, donc `start()` est inerte.
 *
 * « Réduire les animations » (réglage système OU forçage de l'application) est fourni SOUS ce niveau, par
 * `AccessibilityLocalsProvider` dans `ProvideAppLocals` : on lit la valeur que [FeedOverlayMotionLocalsProvider] relaie à
 * toute l'application, la même que lisent les transitions du `NavHost`.
 *
 * #18218 — l'hôte dit aussi à la navigation si un appel vivant a sa capsule ([CallCapsuleTransitions.capsuleLive]) :
 * l'écran d'appel s'y contracte et s'en redéploie. Seul le statut est lu (distinct), jamais le chrono : l'hôte ne se
 * recompose pas chaque seconde.
 *
 * #24160 — tiré vers le bas, le bandeau redevient la vignette sous le doigt ([CallPillPull]) ; de côté, il s'y replie.
 */
@Composable
internal fun AnimatedMinimizedCallPill(
    visible: Boolean,
    callViewModel: CallViewModel,
    navController: NavHostController,
    reducedCall: ReducedCall,
    sizeTier: CallVignetteTier,
    onRingingTap: (() -> Unit)? = null,
    screenShare: CallScreenShareViewModel = hiltViewModel(),
) {
    val reduceMotion = FeedOverlayTransition.reduceMotion
    val capsuleLive by remember(callViewModel) {
        callViewModel.state.map { CallPillPresenter.isMinimizable(it.status) }.distinctUntilChanged()
    }.collectAsStateWithLifecycle(initialValue = CallPillPresenter.isMinimizable(callViewModel.state.value.status))
    // P18.10 — pendant mon partage, le bandeau ne se replie pas en vignette (iOS `mayCollapseToBubble`).
    val sharing by remember(screenShare) {
        screenShare.state.map { it.phase == CallScreenSharePhase.Sharing }.distinctUntilChanged()
    }.collectAsStateWithLifecycle(initialValue = screenShare.state.value.phase == CallScreenSharePhase.Sharing)
    SideEffect { CallCapsuleTransitions.capsuleLive = capsuleLive }
    val undockable = capsuleLive && !sharing
    AnimatedVisibility(
        visible = visible,
        // La vignette tirée du bandeau descend PAR-DESSUS la destination.
        modifier = Modifier.zIndex(1f),
        enter = CallCapsuleTransitions.enter(reduceMotion),
        exit = CallCapsuleTransitions.exit(reduceMotion),
    ) {
        // #23185 — un appel qui sonne encore (bannière rangée) n'est pas « vivant » : il ne se replie pas en vignette.
        val fold = { reducedCall.choose(CallReducedShape.Vignette) }
        CallPillPull(
            enabled = undockable,
            reduceMotion = reduceMotion,
            onFold = fold,
            onUndock = {
                reducedCall.place(reducedCall.placement.copy(verticalFraction = CallReducedForm.UNDOCKED_VERTICAL_FRACTION))
                fold()
            },
            placement = reducedCall.placement,
            sizeTier = sizeTier,
            modifier = Modifier.statusBarsPadding().padding(vertical = MeeshySpacing.xs),
            pulledFace = { face -> PulledCallFace(face, callViewModel, navController) },
        ) {
            MinimizedCallPill(
                callViewModel = callViewModel,
                navController = navController,
                onCollapse = fold.takeIf { undockable },
                onRingingTap = onRingingTap,
            )
        }
    }
}

/**
 * Le visage du bandeau posé sur la forme qui passe de l'une à l'autre : le vrai bandeau, à la largeur de l'écran pour que
 * sa carte (marges comprises) tombe exactement sur la forme visée.
 */
@Composable
private fun PillBandFace(callViewModel: CallViewModel, navController: NavHostController, modifier: Modifier) {
    MinimizedCallPill(callViewModel, navController, modifier.requiredWidth(LocalConfiguration.current.screenWidthDp.dp))
}

/** La forme que prend le bandeau tiré : l'image de l'autre, sur laquelle le bandeau s'efface (iOS `CallDockMorphFace`). */
@Composable
private fun PulledCallFace(face: CallPulledFace, callViewModel: CallViewModel, navController: NavHostController) {
    val state by callViewModel.state.collectAsStateWithLifecycle()
    val peer by callViewModel.peerVisual.collectAsStateWithLifecycle()
    val remote by callViewModel.remoteVideoTracks.collectAsStateWithLifecycle(initialValue = null)
    val track = remote
    CallVignette(
        state = state,
        onClick = {},
        peerAvatarUrl = peer.avatarUrl,
        peerUserId = callViewModel.activeConfig.peerId,
        video = track?.let { live ->
            { modifier -> CallVignettePeerVideo(live, callViewModel.eglBaseContext, modifier) }
        },
        width = face.width.dp,
        height = face.height.dp,
        cornerRadius = face.cornerRadius.dp,
        dockProgress = face.dockProgress,
        bandFace = { modifier -> PillBandFace(callViewModel, navController, modifier) },
    )
}

/**
 * #19701 — l'appel réduit en vignette : la seule autre forme de l'appel réduit, en audio comme en vidéo. Elle lit l'état
 * VIVANT (vidéo de l'autre, la mienne, mon partage) ; posée en dernier calque de l'app, elle reste au-dessus de ce qui se
 * voit. #24128 — ce qu'elle montre est décidé par `CallReducedFrame` : l'hôte ne fait que lui passer les images et
 * l'arrêt du partage, le même que celui de la pastille ([CallScreenShareViewModel.stop]). #24472 — la taille choisie
 * vient de l'hôte de l'app, qui la garde d'une réduction à l'autre.
 */
@Composable
internal fun MinimizedCallVignette(
    callViewModel: CallViewModel,
    navController: NavHostController,
    sizeTier: CallVignetteTier,
    onTierChange: (CallVignetteTier) -> Unit,
    reducedCall: ReducedCall,
    farewell: CallFarewell? = null,
    namesSource: CallHeaderNamesViewModel = hiltViewModel(),
    screenShare: CallScreenShareViewModel = hiltViewModel(),
) {
    val headerNames by rememberCallHeaderNames(callViewModel.activeConfig.conversationId, namesSource)
    val callState by callViewModel.state.collectAsStateWithLifecycle()
    val peerVisual by callViewModel.peerVisual.collectAsStateWithLifecycle()
    val share by screenShare.state.collectAsStateWithLifecycle()
    val remoteVideo by callViewModel.remoteVideoTracks.collectAsStateWithLifecycle(initialValue = null)
    val track = remoteVideo
    val localTrack = callViewModel.localVideoTrack
    CallVignetteLayer(
        state = callState,
        peerAvatarUrl = peerVisual.avatarUrl,
        peerUserId = callViewModel.activeConfig.peerId,
        names = headerNames,
        reduceMotion = FeedOverlayTransition.reduceMotion,
        onClick = {
            navController.navigate(CallRoute.reopen(callViewModel.activeConfig)) { launchSingleTop = true }
        },
        sizeTier = sizeTier,
        onSizeTierChange = onTierChange,
        video = track?.let { live ->
            { modifier -> CallVignettePeerVideo(live, callViewModel.eglBaseContext, modifier) }
        },
        selfVideo = localTrack?.let { mine ->
            { modifier ->
                VideoRenderer(
                    track = mine,
                    eglContext = callViewModel.eglBaseContext,
                    modifier = modifier,
                    mirror = callState.isFrontCamera,
                    overlay = true,
                )
            }
        },
        isSharingScreen = share.phase == CallScreenSharePhase.Sharing,
        onStopScreenShare = screenShare::stop,
        farewell = farewell?.let { CallVignetteFarewell(callState.endReason, callState.durationLabel, it.leaving) },
        placement = reducedCall.placement,
        onPlaced = reducedCall.place,
        // #24160 — poussée contre le bord haut, la vignette devient le bandeau.
        onDock = { reducedCall.choose(CallReducedShape.Pill) },
        bandFace = { modifier -> PillBandFace(callViewModel, navController, modifier) },
        // #24402 — décroché en vidéo depuis la bannière, la vignette part du cadre de sa carte.
        arrival = CallBannerAnswerMorph.accepts(CallBannerAnswerHandoff.arrival, callViewModel.activeConfig.callId),
    )
}
