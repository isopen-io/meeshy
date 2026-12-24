package me.meeshy.app.calls

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.systemGestureExclusion
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.absoluteOffset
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
import androidx.compose.runtime.setValue
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.platform.testTag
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
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.animation.core.tween
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.graphicsLayer
import me.meeshy.sdk.model.call.CallBannerAnswerMorph
import me.meeshy.sdk.model.call.CallBannerArrival
import me.meeshy.sdk.model.call.CallDockMorph
import me.meeshy.sdk.model.call.CallEdgePill
import me.meeshy.sdk.model.call.CallVignettePlacement
import me.meeshy.sdk.model.call.DockRect
import me.meeshy.ui.theme.MeeshyRadius
import kotlin.math.roundToInt
import me.meeshy.feature.calls.R
import me.meeshy.sdk.model.call.CallHeaderNames
import me.meeshy.sdk.model.call.CallReducedCaption
import me.meeshy.sdk.model.call.CallReducedEnding
import me.meeshy.sdk.model.call.CallReducedFrame
import me.meeshy.sdk.model.call.CallStateIcon
import me.meeshy.sdk.model.call.CallVignetteSize
import me.meeshy.sdk.model.call.CallVignetteTier
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.hexColor

private val VIGNETTE_RADIUS = CallVignetteSize.CORNER_RADIUS_DP.dp

/**
 * #19701 — l'appel réduit flotte en UNE vignette rectangulaire, en audio comme en vidéo (iOS `CallBubbleView`, web
 * `CallBubble`). Elle ne porte AUCUN bouton d'appel (#19696) et, depuis #24128, aucun texte : la personne — sa vidéo si
 * sa caméra tourne, sinon son avatar —, ma caméra quand elle tourne, et des icônes ([CallVignette]). Un toucher rouvre l'appel ; le doigt la porte image par image et, au lâcher, l'élan la fait
 * glisser puis la pose au bord le plus proche ([CallVignetteGlide]).
 * #24299 — au repos elle reste sous la bande de l'en-tête ([CallVignetteStage.bounds]), jamais sur ses boutons.
 * #24160 — poussée contre le bord haut, elle devient le bandeau sous le doigt ([onDock], seuils forcés de #24365), et
 * TalkBack a la même chose en action ; sa place ([placement]) survit d'une réduction à l'autre.
 * #24349 — poussée contre un bord gauche ou droit (ou jetée vers lui), elle devient la pilule de bord ([CallEdgePillTab]),
 * qui glisse le long du bord ; tirée hors du bord, elle redevient la vignette ([CallVignetteEdge]).
 * #24472 — le pincement la règle sur trois tailles ([CallVignetteSize]) et TalkBack propose « Agrandir » / « Réduire ».
 * La taille choisie appartient à l'hôte ([sizeTier]), qui la garde pendant tout l'appel comme iOS `CallManager.bubbleSizeTier` :
 * la vignette quitte la composition à chaque réouverture. Montée par l'hôte en DERNIER calque de l'app, elle reste
 * au-dessus de tout ce qui se voit.
 * #24402 — décroché en vidéo depuis la bannière ([arrival]), elle part du cadre de la carte et se pose à sa place
 * ([CallVignetteArrival]).
 * #26108 — le calque ne fait que composer : chaque geste vit dans son porteur d'état, que [CallVignetteArbiter] conduit.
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
    arrival: CallBannerArrival? = null,
) {
    // Lu à la première composition seulement : le relais est retiré ensuite, la forme qui en part le garde.
    val arriving = remember { CallVignetteArrival(arrival) }
    BoxWithConstraints(
        modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing).onPlaced { arriving.placedAt(it) },
    ) {
        val pinch = remember { CallVignettePinch() }
        val stage = CallVignetteStage(
            density = LocalDensity.current,
            containerWidth = constraints.maxWidth.toFloat(),
            containerHeight = constraints.maxHeight.toFloat(),
            dimensions = pinch.dimensions(sizeTier),
            tier = sizeTier,
            reduceMotion = reduceMotion,
            dockAllowed = onDock != null && farewell == null,
            onSizeTierChange = onSizeTierChange,
            onPlaced = onPlaced,
            onDock = onDock,
        )
        val content = CallVignetteContent(
            state, onClick, farewell, peerAvatarUrl, peerUserId, names, video, selfVideo,
            isSharingScreen, onStopScreenShare, bandFace,
        )
        CallVignetteCarried(rememberCallVignetteArbiter(placement, pinch, stage), stage, content, arriving)
    }
}

/** Ce que la vignette montre, tel que l'hôte le donne : le calque le porte sans le lire. */
private data class CallVignetteContent(
    val state: CallUiState,
    val onClick: () -> Unit,
    val farewell: CallVignetteFarewell?,
    val peerAvatarUrl: String?,
    val peerUserId: String,
    val names: CallHeaderNames,
    val video: (@Composable (Modifier) -> Unit)?,
    val selfVideo: (@Composable (Modifier) -> Unit)?,
    val isSharingScreen: Boolean,
    val onStopScreenShare: () -> Unit,
    val bandFace: (@Composable (Modifier) -> Unit)?,
)

/** La forme posée à sa place, sous le doigt : la vignette, la pilule de bord ou la forme entre elles. */
@Composable
private fun BoxScope.CallVignetteCarried(
    arbiter: CallVignetteArbiter,
    stage: CallVignetteStage,
    content: CallVignetteContent,
    arrival: CallVignetteArrival,
) {
    val farewell = content.farewell
    // Où la vignette est posée : le geste compte ses pas à l'écran, sans recomposer.
    val placeHolder = remember { arrayOfNulls<LayoutCoordinates>(1) }
    // Lu seulement à l'adieu : un glissé ne recompose pas la vignette à chaque image.
    val onTrailingSide = farewell != null && arbiter.isOnTrailingSide()
    val docking = arbiter.band.progress
    val sideways = arbiter.edge.progress
    val dims = stage.dimensions
    // La place n'est lue que pendant la poussée vers le bandeau : un glissé ordinaire ne recompose pas à chaque image.
    val frame = arbiter.band.frame(stage.widthDp) {
        with(stage.density) {
            val at = arbiter.place.position.value
            DockRect(at.x.toDp().value, at.y.toDp().value, dims.width, dims.height)
        }
    }
    val appear = remember { Animatable(if (stage.reduceMotion) 0f else 1f) }
    LaunchedEffect(Unit) { appear.animateTo(1f, tween(CallReducedEnding.exitMillis(stage.reduceMotion))) }
    val shown = CallEdgePill.pose(
        DockRect(0f, 0f, dims.width, dims.height),
        DockRect(0f, 0f, CallEdgePill.WIDTH_DP, CallEdgePill.HEIGHT_DP),
        sideways,
    )
    LaunchedEffect(Unit) { arrival.settle() }
    val arriving = arrival.progress
    val sized = arrival.size(DockRect(0f, 0f, frame?.width ?: shown.width, frame?.height ?: shown.height), stage.density)
    val width = sized.width.dp
    val height = sized.height.dp
    Box(
        modifier = Modifier
            .align(AbsoluteAlignment.TopLeft)
            // Physique et non « début » : la place suit le doigt aussi de droite à gauche.
            .absoluteOffset {
                val place = vignetteOffset(arbiter, stage, frame)
                arrival.offset(place)
            }
            // Contre le bord, le glissé est à la pilule, pas au retour système.
            .systemGestureExclusion()
            .graphicsLayer { alpha = appear.value }
            .callVignetteResorbs(farewell?.leaving == true, onTrailingSide, stage.reduceMotion)
            // #24395 — la vignette qui dit la fin ne se porte plus ni ne se règle : elle s'en va.
            .then(
                if (farewell != null) {
                    Modifier
                } else {
                    Modifier.onPlaced { placeHolder[0] = it }.pointerInput(Unit) {
                        detectVignetteGestures(
                            onScreen = { local -> placeHolder[0]?.takeIf { it.isAttached }?.localToRoot(local) ?: local },
                            onStart = { arbiter.grab() },
                            onPan = { amount -> arbiter.drag(amount) },
                            onPinch = { scale -> arbiter.pinched(scale) },
                            onEnd = { velocity, pinchVelocity, pinched -> arbiter.release(velocity, pinchVelocity, pinched) },
                        )
                    }
                },
            )
            .size(width, height),
    ) {
        val bannerRadius = arrival.bannerRadiusDp(stage.density)
        CallVignetteForms(content, stage, arbiter.edge, CallVignetteShape(width, height, docking, sideways, arriving, bannerRadius))
        if (arriving > 0f) {
            CallVignetteArrivalVeil(
                opacity = CallBannerAnswerMorph.veilOpacity(arriving),
                cornerRadius = CallBannerAnswerMorph.cornerRadius(CallVignetteSize.CORNER_RADIUS_DP, bannerRadius, arriving).dp,
            )
        }
    }
}

/** La place de la forme à l'écran, en px : celle du doigt, ou celle que la poussée et la pilule lui donnent. */
private fun Density.vignetteOffset(arbiter: CallVignetteArbiter, stage: CallVignetteStage, frame: DockRect?): IntOffset {
    val x = frame?.x?.dp?.toPx() ?: arbiter.place.position.value.x
    val y = frame?.y?.dp?.toPx() ?: arbiter.place.position.value.y
    if (arbiter.edge.progress <= 0f) return IntOffset(x.roundToInt(), y.roundToInt())
    val vignette = DockRect(x.toDp().value, y.toDp().value, stage.dimensions.width, stage.dimensions.height)
    val posed = arbiter.edge.pose(vignette, stage.widthDp, stage.heightDp)
    return IntOffset(posed.x.dp.roundToPx(), posed.y.dp.roundToPx())
}

/** La forme du moment : sa taille, son avancée vers le bandeau et vers la pilule, et ce qui lui reste de la bannière. */
private data class CallVignetteShape(
    val width: Dp,
    val height: Dp,
    val docking: Float,
    val sideways: Float,
    val arriving: Float,
    val bannerRadiusDp: Float,
)

/** La vignette et la pilule de bord, fondues l'une dans l'autre selon l'avancée vers le bord. */
@Composable
private fun CallVignetteForms(
    content: CallVignetteContent,
    stage: CallVignetteStage,
    edge: CallVignetteEdge,
    shape: CallVignetteShape,
) {
    val sideways = shape.sideways
    val corners = CallEdgePill.corners(edge.edge, CallVignetteSize.CORNER_RADIUS_DP, sideways)
    val dockLabel = stringResource(R.string.call_vignette_dock)
    val dockActions = if (stage.dockAllowed) {
        listOf(CustomAccessibilityAction(dockLabel) { stage.onDock?.invoke(); true })
    } else {
        emptyList()
    }
    if (sideways < 1f) {
        CallVignette(
            state = content.state,
            onClick = content.onClick,
            farewell = content.farewell,
            peerAvatarUrl = content.peerAvatarUrl,
            peerUserId = content.peerUserId,
            names = content.names,
            video = content.video,
            // Sa surface passe au-dessus de la fenêtre, donc du verre de l'arrivée : elle attend que la forme soit posée.
            selfVideo = content.selfVideo.takeIf { shape.arriving == 0f },
            isSharingScreen = content.isSharingScreen,
            onStopScreenShare = content.onStopScreenShare,
            width = shape.width,
            height = shape.height,
            sizeLabel = stringResource(callVignetteTierLabel(stage.tier)),
            sizeActions = callVignetteSizeActions(stage.tier, stage.onSizeTierChange) + dockActions,
            cornerRadius = CallBannerAnswerMorph.cornerRadius(
                CallDockMorph.cornerRadius(CallVignetteSize.CORNER_RADIUS_DP, MeeshyRadius.xxl.value, shape.docking),
                shape.bannerRadiusDp,
                shape.arriving,
            ).dp,
            shape = if (sideways > 0f) corners.toShape() else null,
            dockProgress = shape.docking,
            edgeProgress = sideways,
            bandFace = content.bandFace,
            modifier = Modifier.alpha(1f - sideways),
        )
    }
    if (sideways > 0f) {
        CallEdgePillTab(
            state = content.state,
            names = content.names,
            corners = corners,
            onClick = content.onClick,
            farewell = content.farewell,
            modifier = Modifier.fillMaxSize().alpha(sideways),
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
    shape: Shape? = null,
    dockProgress: Float = 0f,
    edgeProgress: Float = 0f,
    bandFace: (@Composable (Modifier) -> Unit)? = null,
) {
    // Ma vidéo est une surface au-dessus de la fenêtre qui ignore l'opacité : les images quittent la composition à mi-course.
    val imageAlpha = CallDockMorph.vignetteFaceOpacity(maxOf(dockProgress, edgeProgress))
    val atRest = dockProgress == 0f && edgeProgress == 0f
    val bandAlpha = CallDockMorph.bandFaceOpacity(dockProgress)
    val frame = vignetteFrame(state, hasSelfVideo = selfVideo != null, isSharingScreen = isSharingScreen)
    val farewellTitle = farewell?.let { endedMotiveLabel(CallReducedEnding.motive(it.reason)) }
    val spoken = callVignetteSpeech(state, names, frame, farewell, farewellTitle)
    val reopenLabel = stringResource(R.string.call_pill_reopen)
    val accent = hexColor(CallTileRim.peerAvatar(peerUserId, state.peerName))
    val outline = shape ?: RoundedCornerShape(cornerRadius)
    Box(modifier = modifier.size(width, height)) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .callFrameEdgeShadow(outline)
                .clip(outline)
                .background(MeeshyTheme.tokens.backgroundSecondary)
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
                // L'avatar reste SOUS la vidéo (iOS `CallParticipantLayers`) : jamais de vignette vide avant sa première image.
                Box(Modifier.testTag(CALL_VIGNETTE_AVATAR_TAG)) {
                    MeeshyAvatar(
                        name = state.peerName,
                        size = minOf(width, height) * AVATAR_SHARE,
                        containerColor = accent,
                        imageUrl = peerAvatarUrl,
                        modifier = Modifier.alpha(imageAlpha).clearAndSetSemantics { },
                    )
                }
                if (frame.showsPeerVideo) video?.invoke(Modifier.fillMaxSize())
            }
            if (bandAlpha > 0f && bandFace != null) {
                Box(Modifier.fillMaxSize().alpha(bandAlpha).clearAndSetSemantics { }) { bandFace(Modifier.fillMaxSize()) }
            }
            if (frame.showsSelfInset && selfVideo != null && farewell == null && atRest) {
                CallVignetteSelfInset(width, selfVideo)
            }
        }
        if (farewell != null && farewellTitle != null) {
            CallVignetteFarewellFace(farewellTitle, farewell.duration, outline, Modifier.fillMaxSize())
        }
        if (farewell == null && atRest) CallVignetteMarks(state, frame, onStopScreenShare)
    }
}

/** Les images que la vignette montre ([CallReducedFrame]). */
private fun vignetteFrame(state: CallUiState, hasSelfVideo: Boolean, isSharingScreen: Boolean): CallReducedFrame =
    CallReducedFrame.resolve(
        CallReducedFrame.Input(
            isVideoCall = state.isVideoCall,
            isPeerCameraOff = state.isPeerCameraOff,
            isPeerScreenSharing = state.isPeerScreenSharing,
            isLocalVideoEnabled = state.isCameraOn,
            hasLocalVideoTrack = hasSelfVideo,
            isLocalVideoSuspended = state.isOnHold || state.isVideoAutoPaused,
            isSharingScreen = isSharingScreen,
            isPeerMuted = state.isPeerMuted,
        ),
    )

/** Ce que TalkBack lit de la vignette : la fin si l'appel est fini, sinon la personne et ce que disent les icônes. */
@Composable
private fun callVignetteSpeech(
    state: CallUiState,
    names: CallHeaderNames,
    frame: CallReducedFrame,
    farewell: CallVignetteFarewell?,
    farewellTitle: String?,
): String {
    val title = CallReducedCaption.title(names.givenName, names.groupName, displayName = state.peerName)
    val ongoing = stringResource(R.string.call_pill_ongoing, title ?: state.peerName)
    val abnormalSpeech = frame.abnormal?.let { callStateIconSpeech(it, state.reconnectAttempt, state.peerReconnectingName) }
    val sharingSpeech = stringResource(R.string.call_reduced_sharing_a11y).takeIf { frame.showsShareBadge }
    val resources = LocalContext.current.resources
    // La durée se DIT (« 1 minute 28 secondes »), comme la carte de fin du plein écran (iOS `spokenDuration`).
    val farewellSpokenDuration = farewell?.duration?.let { CallSpokenDuration.spoken(resources, state.durationSeconds) }
    return farewellTitle?.let { CallReducedEnding.spoken(it, farewellSpokenDuration) }
        ?: listOfNotNull(ongoing, abnormalSpeech, sharingSpeech).joinToString(", ")
}

/** Ma caméra en incrustation, muette pour TalkBack. */
@Composable
private fun BoxScope.CallVignetteSelfInset(width: Dp, selfVideo: @Composable (Modifier) -> Unit) {
    selfVideo(
        Modifier
            .align(Alignment.BottomEnd)
            .padding(INSET_MARGIN)
            .size(width * INSET_SHARE, width * INSET_SHARE * 4f / 3f)
            .callFrameEdgeShadow(RoundedCornerShape(INSET_RADIUS))
            .clip(RoundedCornerShape(INSET_RADIUS))
            .clearAndSetSemantics { },
    )
}

/** Les icônes de la vignette au repos : le micro coupé de l'autre, et mon partage d'écran. */
@Composable
private fun BoxScope.CallVignetteMarks(state: CallUiState, frame: CallReducedFrame, onStopScreenShare: () -> Unit) {
    frame.abnormal?.let { icon ->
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
    if (frame.showsShareBadge) {
        CallVignetteShareBadge(onStopScreenShare, Modifier.align(Alignment.TopStart))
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

internal const val CALL_VIGNETTE_AVATAR_TAG = "call-vignette-avatar"
private const val AVATAR_SHARE = 0.62f
private const val INSET_SHARE = 0.34f
private val INSET_MARGIN = 6.dp
private val INSET_RADIUS = 8.dp
private val BADGE_SIZE = 24.dp
private val BADGE_ICON = 14.dp
private val BADGE_MARGIN = 6.dp
private val SHARE_TARGET = 44.dp
private const val BADGE_SCRIM_ALPHA = 0.6f
