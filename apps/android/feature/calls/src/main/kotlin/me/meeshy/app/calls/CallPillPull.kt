package me.meeshy.app.calls

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.offset
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.call.CallDockMorph
import me.meeshy.sdk.model.call.CallPillDragAxis
import me.meeshy.sdk.model.call.CallPillRelease
import me.meeshy.sdk.model.call.CallReducedForm
import me.meeshy.sdk.model.call.CallVignetteGlide
import me.meeshy.sdk.model.call.CallVignettePlacement
import me.meeshy.sdk.model.call.CallVignetteSize
import me.meeshy.sdk.model.call.CallVignetteTier
import me.meeshy.sdk.model.call.DockRect
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing

private const val OFF_SCREEN_PX = 100_000

/** La forme intermédiaire entre le bandeau tiré et la vignette : son cadre, son rayon et l'avancée vers le bandeau. */
data class CallPulledFace(val width: Float, val height: Float, val cornerRadius: Float, val dockProgress: Float)

/**
 * #24160 — les gestes du bandeau d'appel réduit (iOS `FloatingCallPillView`) : lu une fois à son départ, un glissé
 * vers le BAS tire la vignette hors du bandeau sous le doigt (élastique, seuils forcés de #24365) ; de CÔTÉ, il le
 * replie (#19701). Le lâcher ne fait que finir le mouvement : [onUndock] ou retour du ressort, et « Réduire les
 * animations » pose sans ressort. TalkBack a la même chose en action sur le bandeau (`CallPill.onCollapse`).
 */
@Composable
fun CallPillPull(
    enabled: Boolean,
    reduceMotion: Boolean,
    onFold: () -> Unit,
    onUndock: () -> Unit,
    placement: CallVignettePlacement,
    sizeTier: CallVignetteTier,
    modifier: Modifier = Modifier,
    pulledFace: @Composable (CallPulledFace) -> Unit = {},
    content: @Composable () -> Unit,
) {
    val shift = remember { Animatable(0f) }
    val pull = remember { Animatable(0f) }
    val scope = rememberCoroutineScope()
    val density = LocalDensity.current
    var size by remember { mutableStateOf(IntSize.Zero) }
    val fold by rememberUpdatedState(onFold)
    val undock by rememberUpdatedState(onUndock)

    fun pullOffsetDp(): Float = CallReducedForm.pillPullOffset(with(density) { pull.value.toDp().value })

    Box(
        modifier = modifier.pointerInput(enabled, reduceMotion) {
            if (!enabled) return@pointerInput
            var total = Offset.Zero
            var axis: CallPillDragAxis? = null
            var tracker = VelocityTracker()
            fun rest() {
                scope.launch { if (reduceMotion) shift.snapTo(0f) else shift.animateTo(0f, MeeshyMotion.callUndock()) }
                scope.launch { if (reduceMotion) pull.snapTo(0f) else pull.animateTo(0f, MeeshyMotion.callUndock()) }
            }
            detectDragGestures(
                onDragStart = {
                    total = Offset.Zero
                    axis = null
                    tracker = VelocityTracker()
                },
                onDrag = { change, amount ->
                    change.consume()
                    total += amount
                    val read = axis ?: CallPillDragAxis.of(total.x, total.y).also { axis = it }
                    tracker.addPosition(change.uptimeMillis, total)
                    scope.launch {
                        if (read == CallPillDragAxis.Pull) pull.snapTo(total.y) else shift.snapTo(total.x)
                    }
                },
                onDragEnd = {
                    val velocity = tracker.calculateVelocity()
                    val dx = with(density) { total.x.toDp().value }
                    val dy = with(density) { total.y.toDp().value }
                    val vy = with(density) { velocity.y.toDp().value }
                    if (axis == CallPillDragAxis.Pull) {
                        val release = CallReducedForm.pillRelease(dy, dy + vy * CallInAppBannerRule.FLICK_HORIZON_SECONDS)
                        if (release == CallPillRelease.Undock) {
                            undock()
                            scope.launch { pull.snapTo(0f) }
                        } else {
                            rest()
                        }
                    } else if (CallVignetteGlide.collapses(dx)) {
                        fold()
                        scope.launch { shift.snapTo(0f) }
                    } else {
                        rest()
                    }
                },
                onDragCancel = { rest() },
            )
        },
    ) {
        val pulled = CallDockMorph.pullProgress(pullOffsetDp())
        Box(
            modifier = Modifier
                .onSizeChanged {
                    size = it
                    CallBandGeometry.heightDp = with(density) { it.height.toDp().value }
                }
                // Par la PLACE, pas par le calque : une vidéo (SurfaceView) suit la mise en page, ni `graphicsLayer` ni `alpha`.
                .offset { IntOffset(shift.value.roundToInt(), if (pulled > 0f) -OFF_SCREEN_PX else 0) },
        ) { content() }
        if (pulled > 0f && size.width > 0) {
            val docked = 1f - pulled
            val dims = CallVignetteSize.interpolated(sizeTier.ordinal.toFloat())
            val boxWidth = with(density) { size.width.toDp().value }
            val safeHeight = LocalConfiguration.current.screenHeightDp.toFloat()
            val rest = CallVignetteGlide.bounds(
                containerWidth = boxWidth,
                containerHeight = safeHeight,
                width = dims.width,
                height = dims.height,
                margin = CallVignetteSize.EDGE_MARGIN_DP,
                headerBand = CallReducedForm.DOCK_ZONE_DP,
            ).rest(placement.trailing, CallReducedForm.UNDOCKED_VERTICAL_FRACTION * safeHeight)
            val band = DockRect(
                x = MeeshySpacing.md.value,
                y = 0f,
                width = boxWidth - MeeshySpacing.md.value * 2,
                height = with(density) { size.height.toDp().value },
            )
            val vignette = DockRect(
                x = rest.x,
                y = rest.y - MeeshySpacing.xs.value,
                width = dims.width,
                height = dims.height,
            )
            val frame = CallDockMorph.frame(vignette, band, docked)
            val face = CallPulledFace(
                width = frame.width,
                height = frame.height,
                cornerRadius = CallDockMorph.cornerRadius(CallVignetteSize.CORNER_RADIUS_DP, MeeshyRadius.xxl.value, docked),
                dockProgress = docked,
            )
            Box(
                modifier = Modifier
                    .layout { measurable, _ ->
                        val width = frame.width.dp.roundToPx()
                        val height = frame.height.dp.roundToPx()
                        val placeable = measurable.measure(Constraints.fixed(width, height))
                        layout(0, 0) { placeable.place(frame.x.dp.toPx().roundToInt(), frame.y.dp.toPx().roundToInt()) }
                    }
                    .clearAndSetSemantics { },
            ) { pulledFace(face) }
        }
    }
}
