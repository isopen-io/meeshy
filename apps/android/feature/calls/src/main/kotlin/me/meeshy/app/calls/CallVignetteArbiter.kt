package me.meeshy.app.calls

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.State
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.hapticfeedback.HapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.call.CallVignettePlacement
import me.meeshy.ui.theme.MeeshyMotion

/**
 * #26108 — l'arbitre des gestes de la vignette (iOS `CallBubbleGestureResolver`) : il mène le doigt au porteur que le
 * geste concerne — la place ([CallVignettePlace]), le pincement ([CallVignettePinch]), la poussée vers le bandeau
 * ([CallVignetteBandPush]) ou la pilule de bord ([CallVignetteEdge]) — sans rien garder lui-même.
 */
@Stable
internal class CallVignetteArbiter(
    val place: CallVignettePlace,
    val pinch: CallVignettePinch,
    val band: CallVignetteBandPush,
    val edge: CallVignetteEdge,
    private val scope: CoroutineScope,
    private val haptics: HapticFeedback,
    private val stage: State<CallVignetteStage>,
) {
    fun grab() {
        place.grab()
        scope.launch {
            place.position.stop()
            edge.morph.stop()
        }
    }

    fun drag(amount: Offset) {
        val pointer = place.carry(amount)
        if (edge.onEdge) pullPill(pointer) else pushVignette(pointer)
    }

    fun pinched(scale: Float) {
        if (!edge.onEdge) pinch.pinch(stage.value.tier, scale)
    }

    fun release(velocity: Offset, pinchVelocity: Float, pinched: Boolean) {
        if (edge.onEdge) {
            pinch.drop()
            releasePill(velocity)
            return
        }
        val now = stage.value
        if (pinched) now.onSizeTierChange(pinch.commit(now.tier, pinchVelocity))
        val docks = CallVignetteDocking.docks(inDp(place.finger.y), inDp(velocity.y), now.dockAllowed, pinched)
        if (docks) dockIntoBand() else settleBack(velocity, pinched)
    }

    /** Le côté où la vignette se résorbe à la fin de l'appel : son bord de pilule, sinon la moitié qu'elle occupe. */
    fun isOnTrailingSide(): Boolean {
        if (edge.onEdge) return edge.isTrailing
        val now = stage.value
        val widthPx = with(now.density) { now.dimensions.width.dp.toPx() }
        return place.position.value.x + widthPx / 2f > now.containerWidth / 2f
    }

    private fun inDp(px: Float): Float = with(stage.value.density) { px.toDp().value }

    /** Le doigt et son élan au lâcher, en dp le long de l'axe horizontal : là où le jet emmènerait la forme. */
    private fun projectedDp(fromPx: Float, velocity: Offset): Float =
        inDp(fromPx) + inDp(velocity.x) * CallInAppBannerRule.FLICK_HORIZON_SECONDS

    private fun pullPill(pointer: Offset) {
        val pulled = edge.pulled(inDp(place.travelledX))
        scope.launch {
            edge.morph.snapTo(pulled)
            place.follow(pointer)
        }
    }

    private fun pushVignette(pointer: Offset) {
        val now = stage.value
        val push = CallVignetteDocking.push(inDp(pointer.y), inDp(place.start.y), now.dockAllowed)
        if (band.crosses(push)) haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
        val shown = Offset(pointer.x, with(now.density) { push.shownTopDp.dp.toPx() })
        val sideways = edge.pushed(inDp(pointer.x), now.dimensions.width, now.widthDp, isDocking = push.dockProgress > 0f)
        scope.launch {
            band.follow(push.dockProgress)
            edge.morph.snapTo(sideways)
            place.follow(shown)
        }
    }

    /** La pilule glisse le long de son bord ; tirée assez loin hors du bord, elle redevient la vignette. */
    private fun releasePill(velocity: Offset) {
        val leaves = edge.leaves(inDp(place.travelledX), projectedDp(place.travelledX, velocity))
        if (leaves) haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
        place.restOnSide(edge.isTrailing, pinned = !leaves)
        morphTo(if (leaves) 0f else 1f, docking = false)
    }

    /** Forcée au-delà d'un bord, ou jetée vers lui, la vignette finit de devenir la pilule collée à ce bord. */
    private fun enterEdgeIfPushed(velocity: Offset): Boolean {
        val now = stage.value
        val enters = edge.enters(inDp(place.finger.x), projectedDp(place.finger.x, velocity), now.dimensions.width, now.widthDp)
        if (!enters) return false
        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
        place.restOnSide(edge.isTrailing, pinned = true)
        morphTo(1f, docking = true)
        return true
    }

    private fun dockIntoBand() {
        val now = stage.value
        morphTo(0f, docking = false)
        band.dockThen(now.reduceMotion, now.onDock)
    }

    private fun settleBack(velocity: Offset, pinched: Boolean) {
        band.springBack(stage.value.reduceMotion)
        if (pinched || !enterEdgeIfPushed(velocity)) {
            morphTo(0f, docking = false)
            place.settle(velocity)
        }
    }

    private fun morphTo(value: Float, docking: Boolean) {
        val spring = if (docking) MeeshyMotion.callDock<Float>() else MeeshyMotion.callUndock<Float>()
        edge.morphTo(scope, value, spring, stage.value.reduceMotion)
    }
}

/** Les porteurs d'état d'une vignette montée, gardés d'une composition à l'autre ; [stage] est relue à chaque geste. */
@Composable
internal fun rememberCallVignetteArbiter(
    placement: CallVignettePlacement,
    pinch: CallVignettePinch,
    stage: CallVignetteStage,
): CallVignetteArbiter {
    val latest = rememberUpdatedState(stage)
    val scope = rememberCoroutineScope()
    val haptics = LocalHapticFeedback.current
    val arbiter = remember {
        CallVignetteArbiter(
            place = CallVignettePlace(placement, scope, latest),
            pinch = pinch,
            band = CallVignetteBandPush(scope),
            edge = CallVignetteEdge(placement),
            scope = scope,
            haptics = haptics,
            stage = latest,
        )
    }
    LaunchedEffect(stage.bounds) { arbiter.place.keepInside() }
    return arbiter
}
