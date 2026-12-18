package me.meeshy.app.calls

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.VectorConverter
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt
import kotlinx.coroutines.launch
import me.meeshy.feature.calls.R
import me.meeshy.sdk.model.call.CallHeaderNames
import me.meeshy.sdk.model.call.CallReducedCaption
import me.meeshy.sdk.model.call.CallReducedFrame
import me.meeshy.sdk.model.call.CallStateIcon
import me.meeshy.sdk.model.call.CallVignetteGlide
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.hexColor

private val VIGNETTE_WIDTH = 90.dp
private val VIGNETTE_HEIGHT = 160.dp
private val VIGNETTE_RADIUS = 20.dp
private val VIGNETTE_MARGIN = 12.dp

/**
 * #19701 — l'appel réduit flotte en UNE vignette rectangulaire, en audio comme en vidéo (iOS `CallBubbleView`, web
 * `CallBubble`). Elle ne porte AUCUN bouton d'appel (#19696) et, depuis #24128, aucun texte : la personne — sa vidéo si
 * sa caméra tourne, sinon son avatar —, ma caméra quand elle tourne, et des icônes ([CallVignette]). Un toucher rouvre l'appel ; le doigt la porte image par image et, au lâcher, l'élan la fait
 * glisser puis la pose au bord le plus proche ([CallVignetteGlide]). Montée par l'hôte en DERNIER calque de l'app, elle
 * reste au-dessus de tout ce qui se voit.
 */
@Composable
fun CallVignetteLayer(
    state: CallUiState,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    peerAvatarUrl: String? = null,
    peerUserId: String = "",
    names: CallHeaderNames = CallHeaderNames(givenName = null, groupName = null),
    reduceMotion: Boolean = LocalReduceMotion.current,
    video: (@Composable (Modifier) -> Unit)? = null,
    selfVideo: (@Composable (Modifier) -> Unit)? = null,
    isSharingScreen: Boolean = false,
    onStopScreenShare: () -> Unit = {},
    signalingDegraded: Boolean = false,
) {
    BoxWithConstraints(modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing)) {
        val density = LocalDensity.current
        val bounds = with(density) {
            val margin = VIGNETTE_MARGIN.toPx()
            CallVignetteGlide.Bounds(
                minX = margin,
                maxX = maxOf(margin, maxWidth.toPx() - VIGNETTE_WIDTH.toPx() - margin),
                minY = margin,
                maxY = maxOf(margin, maxHeight.toPx() - VIGNETTE_HEIGHT.toPx() - margin),
            )
        }
        val maxGlide = with(density) { CallVignetteGlide.MAX_GLIDE_DP.dp.toPx() }
        val position = remember { Animatable(Offset(bounds.maxX, bounds.minY), Offset.VectorConverter) }
        val scope = rememberCoroutineScope()
        LaunchedEffect(bounds) {
            val kept = CallVignetteGlide.landing(position.value.x, position.value.y, 0f, 0f, bounds, maxGlide)
            position.snapTo(Offset(kept.x, kept.y))
        }
        fun settle(velocity: Offset) {
            val landing = CallVignetteGlide.landing(position.value.x, position.value.y, velocity.x, velocity.y, bounds, maxGlide)
            val target = Offset(landing.x, landing.y)
            scope.launch {
                if (reduceMotion) {
                    position.snapTo(target)
                } else {
                    position.animateTo(
                        target,
                        MeeshyMotion.springFor(response = GLIDE_RESPONSE, dampingFraction = CallVignetteGlide.DAMPING),
                        initialVelocity = velocity,
                    )
                }
            }
        }
        CallVignette(
            state = state,
            onClick = onClick,
            peerAvatarUrl = peerAvatarUrl,
            peerUserId = peerUserId,
            names = names,
            video = video,
            selfVideo = selfVideo,
            isSharingScreen = isSharingScreen,
            onStopScreenShare = onStopScreenShare,
            signalingDegraded = signalingDegraded,
            modifier = Modifier
                .offset { IntOffset(position.value.x.roundToInt(), position.value.y.roundToInt()) }
                .pointerInput(bounds, maxGlide, reduceMotion) {
                    val tracker = VelocityTracker()
                    var travelled = Offset.Zero
                    detectDragGestures(
                        onDragStart = {
                            tracker.resetTracking()
                            travelled = Offset.Zero
                            scope.launch { position.stop() }
                        },
                        onDrag = { change, drag ->
                            change.consume()
                            travelled += drag
                            tracker.addPosition(change.uptimeMillis, travelled)
                            scope.launch { position.snapTo(position.value + drag) }
                        },
                        onDragEnd = {
                            val velocity = tracker.calculateVelocity()
                            settle(Offset(velocity.x, velocity.y))
                        },
                        onDragCancel = { settle(Offset.Zero) },
                    )
                },
        )
    }
}

/**
 * La vignette elle-même (#24128) : rien que des IMAGES ([CallReducedFrame]) — l'autre (sa vidéo, sinon son avatar), ma
 * caméra en incrustation quand elle tourne et seulement alors, une icône pour un état anormal, et l'icône de MON partage
 * d'écran, dont le toucher propose « Arrêter le partage ». Ni nom, ni durée ; TalkBack lit la personne, l'état et ce que
 * disent les icônes. Un toucher ailleurs rouvre l'appel.
 */
@Composable
fun CallVignette(
    state: CallUiState,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    peerAvatarUrl: String? = null,
    peerUserId: String = "",
    names: CallHeaderNames = CallHeaderNames(givenName = null, groupName = null),
    video: (@Composable (Modifier) -> Unit)? = null,
    selfVideo: (@Composable (Modifier) -> Unit)? = null,
    isSharingScreen: Boolean = false,
    onStopScreenShare: () -> Unit = {},
    signalingDegraded: Boolean = false,
) {
    val frame = CallReducedFrame.resolve(
        CallReducedFrame.Input(
            isVideoCall = state.isVideoCall,
            isPeerCameraOff = state.isPeerCameraOff,
            isPeerScreenSharing = state.isPeerScreenSharing,
            isLocalVideoEnabled = state.isCameraOn,
            hasLocalVideoTrack = selfVideo != null,
            isLocalVideoSuspended = state.isOnHold || state.isVideoAutoPaused,
            isSharingScreen = isSharingScreen,
            isReconnecting = state.status == CallStatus.RECONNECTING,
            isSignalingDegraded = signalingDegraded,
            isPeerMuted = state.isPeerMuted,
        ),
    )
    val title = CallReducedCaption.title(names.givenName, names.groupName, displayName = state.peerName)
    val ongoing = stringResource(R.string.call_pill_ongoing, title ?: state.peerName)
    val abnormalSpeech = frame.abnormal?.let { callStateIconSpeech(it, state.reconnectAttempt) }
    val sharingSpeech = stringResource(R.string.call_reduced_sharing_a11y).takeIf { frame.showsShareBadge }
    val spoken = listOfNotNull(ongoing, abnormalSpeech, sharingSpeech).joinToString(", ")
    val reopenLabel = stringResource(R.string.call_pill_reopen)
    val accent = hexColor(CallTileRim.peerAvatar(peerUserId, state.peerName))
    val rim = CallTileRim.reducedRim(peerUserId, state.peerName, MeeshyTheme.tokens.warning)
    val shape = RoundedCornerShape(VIGNETTE_RADIUS)
    Box(modifier = modifier.size(VIGNETTE_WIDTH, VIGNETTE_HEIGHT)) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .clip(shape)
                .background(MeeshyTheme.tokens.backgroundSecondary)
                .border(rim, shape)
                .clickable(onClickLabel = reopenLabel, onClick = onClick)
                .semantics { contentDescription = spoken },
            contentAlignment = Alignment.Center,
        ) {
            if (frame.showsPeerVideo && video != null) {
                video(Modifier.fillMaxSize())
            } else {
                MeeshyAvatar(
                    name = state.peerName,
                    size = 56.dp,
                    containerColor = accent,
                    imageUrl = peerAvatarUrl,
                    modifier = Modifier.clearAndSetSemantics { },
                )
            }
            if (frame.showsSelfInset && selfVideo != null) {
                selfVideo(
                    Modifier
                        .align(Alignment.BottomEnd)
                        .padding(INSET_MARGIN)
                        .size(INSET_WIDTH, INSET_HEIGHT)
                        .clip(RoundedCornerShape(INSET_RADIUS))
                        .border(1.dp, Color.White.copy(alpha = INSET_RIM_ALPHA), RoundedCornerShape(INSET_RADIUS))
                        .clearAndSetSemantics { },
                )
            }
        }
        frame.abnormal?.let { icon ->
            CallStateIconBadge(
                icon = icon,
                reconnectAttempt = state.reconnectAttempt,
                tint = if (icon == CallStateIcon.PEER_MUTED) Color.White else callStateIconTint(icon),
                background = Color.Black.copy(alpha = BADGE_SCRIM_ALPHA),
                size = BADGE_SIZE,
                modifier = Modifier.align(Alignment.TopEnd).padding(BADGE_MARGIN),
            )
        }
        if (frame.showsShareBadge) {
            CallVignetteShareBadge(onStopScreenShare, Modifier.align(Alignment.TopStart))
        }
    }
}

/**
 * #24128 — l'icône de MON partage d'écran sur la vignette : la toucher propose « Arrêter le partage » (un petit menu) ; le
 * confirmer arrête le partage, par le même chemin que l'« Arrêter » de la pastille. Une cible de 44 dp.
 */
@Composable
private fun CallVignetteShareBadge(onStopScreenShare: () -> Unit, modifier: Modifier = Modifier) {
    var proposing by remember { mutableStateOf(false) }
    val sharing = stringResource(R.string.call_reduced_sharing_a11y)
    val stopLabel = stringResource(R.string.call_reduced_stop_share)
    Box(modifier = modifier) {
        Box(
            modifier = Modifier
                .size(SHARE_TARGET)
                .clickable(onClickLabel = stopLabel, role = Role.Button) { proposing = true }
                .semantics { contentDescription = sharing },
            contentAlignment = Alignment.Center,
        ) {
            Box(
                modifier = Modifier.size(BADGE_SIZE).background(MeeshyPalette.Error, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                Icon(MeeshyIcons.FlipToFront, contentDescription = null, tint = Color.White, modifier = Modifier.size(BADGE_ICON))
            }
        }
        DropdownMenu(expanded = proposing, onDismissRequest = { proposing = false }) {
            DropdownMenuItem(
                text = { Text(stopLabel) },
                leadingIcon = { Icon(MeeshyIcons.StopScreenShare, contentDescription = null, tint = MeeshyPalette.Error) },
                onClick = {
                    proposing = false
                    onStopScreenShare()
                },
            )
        }
    }
}

private val INSET_WIDTH = VIGNETTE_WIDTH * 0.34f
private val INSET_HEIGHT = INSET_WIDTH * 4f / 3f
private val INSET_MARGIN = 6.dp
private val INSET_RADIUS = 8.dp
private const val INSET_RIM_ALPHA = 0.8f
private val BADGE_SIZE = 24.dp
private val BADGE_ICON = 14.dp
private val BADGE_MARGIN = 6.dp
private val SHARE_TARGET = 44.dp
private const val BADGE_SCRIM_ALPHA = 0.6f

/** La raideur de Spring.StiffnessMediumLow (400), dite en réponse iOS : (2π / 0,314)² ≈ 400. */
private const val GLIDE_RESPONSE = 0.314f
