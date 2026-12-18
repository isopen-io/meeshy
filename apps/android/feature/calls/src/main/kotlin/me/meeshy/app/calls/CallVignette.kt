package me.meeshy.app.calls

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.VectorConverter
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt
import kotlinx.coroutines.launch
import me.meeshy.feature.calls.R
import me.meeshy.sdk.model.call.CallHeaderNames
import me.meeshy.sdk.model.call.CallReducedCaption
import me.meeshy.sdk.model.call.CallReducedFrame
import me.meeshy.sdk.model.call.CallStateIcon
import me.meeshy.sdk.model.call.CallEdgePill
import me.meeshy.sdk.model.call.CallVignetteGlide
import me.meeshy.sdk.model.call.CallVignetteSize
import me.meeshy.sdk.model.call.CallVignetteTier
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.hexColor

private val VIGNETTE_RADIUS = CallVignetteSize.CORNER_RADIUS_DP.dp
private val VIGNETTE_MARGIN = CallVignetteSize.EDGE_MARGIN_DP.dp

/**
 * #19701 — l'appel réduit flotte en UNE vignette rectangulaire, en audio comme en vidéo (iOS `CallBubbleView`, web
 * `CallBubble`). Elle ne porte AUCUN bouton d'appel (#19696) et, depuis #24128, aucun texte : la personne — sa vidéo si
 * sa caméra tourne, sinon son avatar —, ma caméra quand elle tourne, et des icônes ([CallVignette]). Un toucher rouvre l'appel ; le doigt la porte image par image et, au lâcher, l'élan la fait
 * glisser puis la pose au bord le plus proche ([CallVignetteGlide]).
 * #24472 — le pincement la règle sur trois tailles ([CallVignetteSize]), TalkBack propose « Agrandir » / « Réduire », et
 * poussée de 28 dp contre un bord elle devient la pastille de bord ([CallEdgePill]) que 72 dp de traction rendent en
 * vignette. Montée par l'hôte en DERNIER calque de l'app, elle reste au-dessus de tout ce qui se voit.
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
        var tierIndex by rememberSaveable { mutableStateOf(0) }
        var pinchProgress by remember { mutableStateOf<Float?>(null) }
        var pillEdge by remember { mutableStateOf<CallEdgePill.Edge?>(null) }
        val tier = CallVignetteTier.values()[tierIndex]
        val dims = CallVignetteSize.interpolated(pinchProgress ?: tierIndex.toFloat())
        val bounds = with(density) {
            val margin = VIGNETTE_MARGIN.toPx()
            CallVignetteGlide.Bounds(
                minX = margin,
                maxX = maxOf(margin, maxWidth.toPx() - dims.width.dp.toPx() - margin),
                minY = margin,
                maxY = maxOf(margin, maxHeight.toPx() - dims.height.dp.toPx() - margin),
            )
        }
        val maxGlide = with(density) { CallVignetteGlide.MAX_GLIDE_DP.dp.toPx() }
        val position = remember { Animatable(Offset(bounds.maxX, bounds.minY), Offset.VectorConverter) }
        val scope = rememberCoroutineScope()
        val containerWidthDp = maxWidth.value
        val containerHeightDp = maxHeight.value
        fun pillTarget(edge: CallEdgePill.Edge, centerY: Float): Offset {
            val (x, y) = CallEdgePill.topLeft(edge, centerY / density.density, containerWidthDp, containerHeightDp)
            return Offset(x * density.density, y * density.density)
        }
        fun animateTo(target: Offset, velocity: Offset, from: Offset? = null) {
            scope.launch {
                from?.let { position.snapTo(it) }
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
        LaunchedEffect(bounds) {
            val edge = pillEdge
            if (edge != null) {
                position.snapTo(pillTarget(edge, position.value.y + with(density) { (CallEdgePill.HEIGHT_DP / 2).dp.toPx() }))
            } else {
                val kept = CallVignetteGlide.landing(position.value.x, position.value.y, 0f, 0f, bounds, maxGlide)
                position.snapTo(Offset(kept.x, kept.y))
            }
        }
        fun settle(velocity: Offset) {
            val landing = CallVignetteGlide.landing(position.value.x, position.value.y, velocity.x, velocity.y, bounds, maxGlide)
            animateTo(Offset(landing.x, landing.y), velocity)
        }
        fun endPillGesture(edge: CallEdgePill.Edge, velocity: Offset) {
            val centerY = position.value.y + with(density) { (CallEdgePill.HEIGHT_DP / 2).dp.toPx() }
            val restX = pillTarget(edge, centerY).x
            val moved = (position.value.x - restX) / density.density
            val predicted = moved + velocity.x * CallVignetteGlide.PROJECTION_SECONDS / density.density
            if (CallEdgePill.leavesEdge(CallEdgePill.away(moved, edge), CallEdgePill.away(predicted, edge))) {
                pillEdge = null
                val top = with(density) { centerY - (dims.height / 2).dp.toPx() }
                val landing = CallVignetteGlide.landing(position.value.x, top, velocity.x, velocity.y, bounds, maxGlide)
                animateTo(Offset(landing.x, landing.y), velocity, from = Offset(position.value.x, top))
            } else {
                animateTo(pillTarget(edge, centerY), Offset.Zero)
            }
        }
        fun endVignetteGesture(velocity: Offset) {
            val left = position.value.x / density.density
            val now = CallEdgePill.overshoot(left, dims.width, containerWidthDp)
            val ahead = left + velocity.x * CallVignetteGlide.PROJECTION_SECONDS / density.density
            val predicted = CallEdgePill.overshoot(ahead, dims.width, containerWidthDp)
            if (CallEdgePill.becomesPill(now.amount, if (predicted.edge == now.edge) predicted.amount else 0f)) {
                pillEdge = now.edge
                animateTo(pillTarget(now.edge, position.value.y + with(density) { (dims.height / 2).dp.toPx() }), Offset.Zero)
            } else {
                settle(velocity)
            }
        }
        val sizeActions = callVignetteSizeActions(tier) { stepped ->
            tierIndex = stepped.ordinal
        }
        val gestureModifier = Modifier
            .offset { IntOffset(position.value.x.roundToInt(), position.value.y.roundToInt()) }
            .pointerInput(bounds, maxGlide, reduceMotion, tierIndex) {
                detectVignetteGestures(
                    onStart = { scope.launch { position.stop() } },
                    onPan = { drag -> scope.launch { position.snapTo(position.value + drag) } },
                    onPinch = { scale -> if (pillEdge == null) pinchProgress = CallVignetteSize.progress(tier, scale) },
                    onEnd = { velocity, pinchVelocity, pinched ->
                        val edge = pillEdge
                        when {
                            pinched && edge == null -> {
                                val progress = pinchProgress ?: tierIndex.toFloat()
                                tierIndex = CallVignetteSize.nextTier(progress, pinchVelocity).ordinal
                                pinchProgress = null
                            }
                            edge != null -> endPillGesture(edge, velocity)
                            else -> endVignetteGesture(velocity)
                        }
                    },
                )
            }
        val edge = pillEdge
        if (edge != null) {
            CallEdgePillTab(
                state = state,
                edge = edge,
                onClick = onClick,
                names = names,
                modifier = gestureModifier,
            )
        } else {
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
                width = dims.width.dp,
                height = dims.height.dp,
                sizeLabel = stringResource(callVignetteTierLabel(tier)),
                sizeActions = sizeActions,
                modifier = gestureModifier,
            )
        }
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
    width: Dp = 90.dp,
    height: Dp = 160.dp,
    sizeLabel: String? = null,
    sizeActions: List<CustomAccessibilityAction> = emptyList(),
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
    Box(modifier = modifier.size(width, height)) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .clip(shape)
                .background(MeeshyTheme.tokens.backgroundSecondary)
                .border(rim, shape)
                .clickable(onClickLabel = reopenLabel, onClick = onClick)
                .semantics {
                    contentDescription = spoken
                    sizeLabel?.let { stateDescription = it }
                    if (sizeActions.isNotEmpty()) customActions = sizeActions
                },
            contentAlignment = Alignment.Center,
        ) {
            if (frame.showsPeerVideo && video != null) {
                video(Modifier.fillMaxSize())
            } else {
                MeeshyAvatar(
                    name = state.peerName,
                    size = width * AVATAR_SHARE,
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
                        .size(width * INSET_SHARE, width * INSET_SHARE * 4f / 3f)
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

private const val AVATAR_SHARE = 0.62f
private const val INSET_SHARE = 0.34f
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
