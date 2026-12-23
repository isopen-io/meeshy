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
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.animation.core.tween
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import me.meeshy.sdk.model.call.CallDockMorph
import me.meeshy.sdk.model.call.CallReducedForm
import me.meeshy.sdk.model.call.CallVignettePlacement
import me.meeshy.sdk.model.call.CallVignetteRelease
import me.meeshy.sdk.model.call.DockRect
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import kotlin.math.roundToInt
import kotlinx.coroutines.launch
import me.meeshy.feature.calls.R
import me.meeshy.sdk.model.call.CallHeaderNames
import me.meeshy.sdk.model.call.CallReducedCaption
import me.meeshy.sdk.model.call.CallReducedEnding
import me.meeshy.sdk.model.call.CallReducedFrame
import me.meeshy.sdk.model.call.CallStateIcon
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
 * #24160 — poussée contre le bord haut, elle devient le bandeau sous le doigt ([onDock], seuils forcés de #24365), et
 * TalkBack a la même chose en action ; sa place ([placement]) survit d'une réduction à l'autre.
 * #24472 — le pincement la règle sur trois tailles ([CallVignetteSize]) et TalkBack propose « Agrandir » / « Réduire ».
 * La taille choisie appartient à l'hôte ([sizeTier]), qui la garde pendant tout l'appel comme iOS `CallManager.bubbleSizeTier` :
 * la vignette quitte la composition à chaque réouverture. Montée par l'hôte en DERNIER calque de l'app, elle reste
 * au-dessus de tout ce qui se voit.
 */
@Composable
fun CallVignetteLayer(
    state: CallUiState,
    onClick: () -> Unit,
    sizeTier: CallVignetteTier,
    onSizeTierChange: (CallVignetteTier) -> Unit,
    modifier: Modifier = Modifier,
    peerAvatarUrl: String? = null,
    peerUserId: String = "",
    names: CallHeaderNames = CallHeaderNames(givenName = null, groupName = null),
    reduceMotion: Boolean = LocalReduceMotion.current,
    video: (@Composable (Modifier) -> Unit)? = null,
    selfVideo: (@Composable (Modifier) -> Unit)? = null,
    isSharingScreen: Boolean = false,
    onStopScreenShare: () -> Unit = {},
    farewell: CallVignetteFarewell? = null,
    placement: CallVignettePlacement = CallVignettePlacement(),
    onPlaced: (CallVignettePlacement) -> Unit = {},
    onDock: (() -> Unit)? = null,
    bandFace: (@Composable (Modifier) -> Unit)? = null,
) {
    BoxWithConstraints(modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing)) {
        val density = LocalDensity.current
        var pinchProgress by remember { mutableStateOf<Float?>(null) }
        val dims = CallVignetteSize.interpolated(pinchProgress ?: sizeTier.ordinal.toFloat())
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
        val position = remember {
            val x = if (placement.trailing) bounds.maxX else bounds.minX
            val y = (placement.verticalFraction * constraints.maxHeight).coerceIn(bounds.minY, maxOf(bounds.minY, bounds.maxY))
            Animatable(Offset(x, y), Offset.VectorConverter)
        }
        val dock = remember { Animatable(0f) }
        var finger by remember { mutableStateOf(Offset.Zero) }
        var startY by remember { mutableStateOf(0f) }
        val haptics = LocalHapticFeedback.current
        val dockAllowed = onDock != null && farewell == null
        val scope = rememberCoroutineScope()
        LaunchedEffect(bounds) {
            val kept = CallVignetteGlide.landing(position.value.x, position.value.y, 0f, 0f, bounds, maxGlide)
            position.snapTo(Offset(kept.x, kept.y))
        }
        fun settle(velocity: Offset) {
            val landing = CallVignetteGlide.landing(position.value.x, position.value.y, velocity.x, velocity.y, bounds, maxGlide)
            val target = Offset(landing.x, landing.y)
            onPlaced(CallVignettePlacement(landing.x > bounds.minX, landing.y / constraints.maxHeight))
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
        val pinchTo by rememberUpdatedState<(Float) -> Unit> { scale ->
            pinchProgress = CallVignetteSize.progress(sizeTier, scale)
        }
        val drag by rememberUpdatedState<(Offset) -> Unit> { amount ->
            finger += amount
            val topEdge = with(density) { finger.y.toDp().value }
            val shownY = if (dockAllowed) {
                val room = with(density) { startY.toDp().value }
                val translation = with(density) { (finger.y - startY).toDp().value }
                startY + with(density) { CallReducedForm.elasticVerticalTranslation(translation, room).dp.toPx() }
            } else {
                finger.y
            }
            val progress = if (dockAllowed) CallReducedForm.dockProgress(topEdge) else 0f
            if ((progress >= 1f) != (dock.value >= 1f)) haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
            val shown = Offset(finger.x, shownY)
            scope.launch {
                dock.snapTo(progress)
                position.snapTo(shown)
            }
        }
        val release by rememberUpdatedState<(Offset, Float, Boolean) -> Unit> { velocity, pinchVelocity, pinched ->
            if (pinched) {
                onSizeTierChange(CallVignetteSize.nextTier(pinchProgress ?: sizeTier.ordinal.toFloat(), pinchVelocity))
                pinchProgress = null
            }
            val topEdge = with(density) { finger.y.toDp().value }
            val predicted = topEdge + with(density) { velocity.y.toDp().value } * CallInAppBannerRule.FLICK_HORIZON_SECONDS
            if (dockAllowed && !pinched && CallReducedForm.vignetteRelease(topEdge, predicted) == CallVignetteRelease.Dock) {
                scope.launch {
                    if (!reduceMotion) dock.animateTo(1f, MeeshyMotion.callDock())
                    onDock?.invoke()
                }
            } else {
                scope.launch { if (reduceMotion) dock.snapTo(0f) else dock.animateTo(0f, MeeshyMotion.callUndock()) }
                settle(velocity)
            }
        }
        // Lu seulement à l'adieu : un glissé ne recompose pas la vignette à chaque image.
        val onTrailingSide = farewell != null &&
            position.value.x + with(density) { dims.width.dp.toPx() } / 2f > constraints.maxWidth / 2f
        val docking = dock.value.coerceIn(0f, 1f)
        val frame = if (docking > 0f) {
            with(density) {
                CallDockMorph.frame(
                    vignette = DockRect(position.value.x.toDp().value, position.value.y.toDp().value, dims.width, dims.height),
                    band = DockRect(
                        x = MeeshySpacing.md.value,
                        y = MeeshySpacing.xs.value,
                        width = maxWidth.value - MeeshySpacing.md.value * 2,
                        height = CallBandGeometry.heightDp ?: CallBandGeometry.FALLBACK_HEIGHT_DP,
                    ),
                    progress = docking,
                )
            }
        } else {
            null
        }
        val dockLabel = stringResource(R.string.call_vignette_dock)
        val dockActions = if (dockAllowed) listOf(CustomAccessibilityAction(dockLabel) { onDock?.invoke(); true }) else emptyList()
        val appear = remember { Animatable(if (reduceMotion) 0f else 1f) }
        LaunchedEffect(Unit) { appear.animateTo(1f, tween(CallReducedEnding.exitMillis(reduceMotion))) }
        CallVignette(
            state = state,
            onClick = onClick,
            farewell = farewell,
            peerAvatarUrl = peerAvatarUrl,
            peerUserId = peerUserId,
            names = names,
            video = video,
            selfVideo = selfVideo,
            isSharingScreen = isSharingScreen,
            onStopScreenShare = onStopScreenShare,
            width = frame?.width?.dp ?: dims.width.dp,
            height = frame?.height?.dp ?: dims.height.dp,
            sizeLabel = stringResource(callVignetteTierLabel(sizeTier)),
            sizeActions = callVignetteSizeActions(sizeTier, onSizeTierChange) + dockActions,
            cornerRadius = CallDockMorph.cornerRadius(CallVignetteSize.CORNER_RADIUS_DP, MeeshyRadius.xxl.value, docking).dp,
            dockProgress = docking,
            bandFace = bandFace,
            modifier = Modifier
                .offset {
                    val x = frame?.x?.dp?.toPx() ?: position.value.x
                    val y = frame?.y?.dp?.toPx() ?: position.value.y
                    IntOffset(x.roundToInt(), y.roundToInt())
                }
                .graphicsLayer { alpha = appear.value }
                .callVignetteResorbs(farewell?.leaving == true, onTrailingSide, reduceMotion)
                // #24395 — la vignette qui dit la fin ne se porte plus ni ne se règle : elle s'en va.
                .then(
                    if (farewell != null) {
                        Modifier
                    } else {
                        Modifier.pointerInput(Unit) {
                            detectVignetteGestures(
                                onStart = {
                                    finger = position.value
                                    startY = position.value.y
                                    scope.launch { position.stop() }
                                },
                                onPan = { amount -> drag(amount) },
                                onPinch = { scale -> pinchTo(scale) },
                                onEnd = { velocity, pinchVelocity, pinched -> release(velocity, pinchVelocity, pinched) },
                            )
                        }
                    },
                ),
        )
    }
}

/**
 * La vignette elle-même (#24128) : rien que des IMAGES ([CallReducedFrame]) — l'autre (sa vidéo, sinon son avatar), ma
 * caméra en incrustation quand elle tourne et seulement alors, le micro coupé de l'autre, et l'icône de MON partage
 * d'écran, dont le toucher propose « Arrêter le partage ». Ni nom, ni durée, ni état du lien (#24308, #25891) ; TalkBack
 * lit la personne et ce que disent les icônes. Un toucher ailleurs rouvre l'appel.
 * #24395 — une seule exception, l'adieu ([farewell]) : l'appel terminé, elle dit « Appel terminé » et la durée, ne se
 * rouvre plus et ne se règle plus, puis se résorbe ([callVignetteResorbs]).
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
    width: Dp = 90.dp,
    height: Dp = 160.dp,
    sizeLabel: String? = null,
    sizeActions: List<CustomAccessibilityAction> = emptyList(),
    farewell: CallVignetteFarewell? = null,
    cornerRadius: Dp = VIGNETTE_RADIUS,
    dockProgress: Float = 0f,
    bandFace: (@Composable (Modifier) -> Unit)? = null,
) {
    val imageAlpha = CallDockMorph.vignetteFaceOpacity(dockProgress)
    val bandAlpha = CallDockMorph.bandFaceOpacity(dockProgress)
    val frame = CallReducedFrame.resolve(
        CallReducedFrame.Input(
            isVideoCall = state.isVideoCall,
            isPeerCameraOff = state.isPeerCameraOff,
            isPeerScreenSharing = state.isPeerScreenSharing,
            isLocalVideoEnabled = state.isCameraOn,
            hasLocalVideoTrack = selfVideo != null,
            isLocalVideoSuspended = state.isOnHold || state.isVideoAutoPaused,
            isSharingScreen = isSharingScreen,
            isPeerMuted = state.isPeerMuted,
        ),
    )
    val title = CallReducedCaption.title(names.givenName, names.groupName, displayName = state.peerName)
    val ongoing = stringResource(R.string.call_pill_ongoing, title ?: state.peerName)
    val abnormalSpeech = frame.abnormal?.let { callStateIconSpeech(it, state.reconnectAttempt, state.peerReconnectingName) }
    val sharingSpeech = stringResource(R.string.call_reduced_sharing_a11y).takeIf { frame.showsShareBadge }
    val farewellTitle = farewell?.let { endedMotiveLabel(CallReducedEnding.motive(it.reason)) }
    val resources = LocalContext.current.resources
    // La durée se DIT (« 1 minute 28 secondes »), comme la carte de fin du plein écran (iOS `spokenDuration`).
    val farewellSpokenDuration = farewell?.duration?.let { CallSpokenDuration.spoken(resources, state.durationSeconds) }
    val spoken = farewellTitle?.let { CallReducedEnding.spoken(it, farewellSpokenDuration) }
        ?: listOfNotNull(ongoing, abnormalSpeech, sharingSpeech).joinToString(", ")
    val reopenLabel = stringResource(R.string.call_pill_reopen)
    val accent = hexColor(CallTileRim.peerAvatar(peerUserId, state.peerName))
    val rim = CallTileRim.reducedRim(peerUserId, state.peerName, MeeshyTheme.tokens.warning)
    val shape = RoundedCornerShape(cornerRadius)
    Box(modifier = modifier.size(width, height)) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .clip(shape)
                .background(MeeshyTheme.tokens.backgroundSecondary)
                .border(rim, shape)
                .then(if (farewell == null) Modifier.clickable(onClickLabel = reopenLabel, onClick = onClick) else Modifier)
                .semantics {
                    contentDescription = spoken
                    if (farewell != null) {
                        liveRegion = LiveRegionMode.Polite
                    } else {
                        sizeLabel?.let { stateDescription = it }
                        if (sizeActions.isNotEmpty()) customActions = sizeActions
                    }
                },
            contentAlignment = Alignment.Center,
        ) {
            if (imageAlpha > 0f) {
                if (frame.showsPeerVideo && video != null) {
                    video(Modifier.fillMaxSize())
                } else {
                    MeeshyAvatar(
                        name = state.peerName,
                        size = minOf(width, height) * AVATAR_SHARE,
                        containerColor = accent,
                        imageUrl = peerAvatarUrl,
                        modifier = Modifier.alpha(imageAlpha).clearAndSetSemantics { },
                    )
                }
            }
            if (bandAlpha > 0f && bandFace != null) {
                Box(Modifier.fillMaxSize().alpha(bandAlpha).clearAndSetSemantics { }) { bandFace(Modifier.fillMaxSize()) }
            }
            if (frame.showsSelfInset && selfVideo != null && farewell == null && dockProgress == 0f) {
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
        if (farewell != null && farewellTitle != null) {
            CallVignetteFarewellFace(farewellTitle, farewell.duration, shape, Modifier.fillMaxSize())
        }
        frame.abnormal?.takeIf { farewell == null && dockProgress == 0f }?.let { icon ->
            CallStateIconBadge(
                icon = icon,
                reconnectAttempt = state.reconnectAttempt,
                peerName = state.peerReconnectingName,
                tint = if (icon == CallStateIcon.PEER_MUTED) Color.White else callStateIconTint(icon),
                background = Color.Black.copy(alpha = BADGE_SCRIM_ALPHA),
                size = BADGE_SIZE,
                modifier = Modifier.align(Alignment.TopEnd).padding(BADGE_MARGIN),
            )
        }
        if (frame.showsShareBadge && farewell == null && dockProgress == 0f) {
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
