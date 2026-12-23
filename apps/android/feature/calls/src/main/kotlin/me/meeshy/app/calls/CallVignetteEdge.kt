package me.meeshy.app.calls

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationSpec
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.call.CallEdgePill
import me.meeshy.sdk.model.call.CallVignettePlacement
import me.meeshy.sdk.model.call.DockRect

/**
 * #24349 — la vignette rangée en pilule de bord : rangée ou non ([onEdge]), contre quel bord ([edge]), et le morphe de la
 * vignette (0) à la pilule (1) ([morph]) que le doigt porte et que le ressort du lâcher finit (iOS `isOnEdge` et
 * `edgeTravel` de `CallBubbleView`). Les décisions sont celles de [CallEdgePill], en dp ; [CallVignetteArbiter] ne fait que convertir
 * ses pixels et dire la place.
 */
@Stable
internal class CallVignetteEdge(placement: CallVignettePlacement) {
    var onEdge by mutableStateOf(placement.onEdge)
        private set
    var edge by mutableStateOf(if (placement.trailing) CallEdgePill.Edge.TRAILING else CallEdgePill.Edge.LEADING)
        private set
    val morph = Animatable(if (placement.onEdge) 1f else 0f)

    /** La part du morphe à l'écran, bornée : le ressort qui dépasse ne déforme pas la forme. */
    val progress: Float get() = morph.value.coerceIn(0f, 1f)

    val isTrailing: Boolean get() = edge == CallEdgePill.Edge.TRAILING

    /** Le morphe finit sa course au ressort du lâcher, ou se pose d'un coup avec les animations réduites. */
    fun morphTo(scope: CoroutineScope, value: Float, spring: AnimationSpec<Float>, reduceMotion: Boolean) {
        scope.launch { if (reduceMotion) morph.snapTo(value) else morph.animateTo(value, spring) }
    }

    /** La vignette poussée sous le doigt : le bord qu'elle dépasse devient le sien, et le doigt porte la moitié du morphe. */
    fun pushed(leftDp: Float, widthDp: Float, containerWidthDp: Float, isDocking: Boolean): Float {
        val over = CallEdgePill.overshoot(leftDp, widthDp, containerWidthDp)
        if (over.amount > 0f) edge = over.edge
        return if (isDocking) 0f else CallEdgePill.pushProgress(over.amount)
    }

    /** La pilule tirée de [travelledDp] : seul l'écart à son bord défait le morphe. */
    fun pulled(travelledDp: Float): Float = 1f - CallEdgePill.pullOffProgress(CallEdgePill.away(travelledDp, edge))

    /** Le lâcher d'une vignette : forcée au-delà d'un bord, ou jetée vers lui ([projectedLeftDp]), elle s'y range. */
    fun enters(leftDp: Float, projectedLeftDp: Float, widthDp: Float, containerWidthDp: Float): Boolean {
        val side = CallEdgePill.entry(
            now = CallEdgePill.overshoot(leftDp, widthDp, containerWidthDp),
            predicted = CallEdgePill.overshoot(projectedLeftDp, widthDp, containerWidthDp),
        ) ?: return false
        edge = side
        onEdge = true
        return true
    }

    /** Le lâcher d'une pilule : tirée assez loin hors de son bord, ou jetée ([projectedDp]), elle redevient la vignette. */
    fun leaves(travelledDp: Float, projectedDp: Float): Boolean {
        val leaves = CallEdgePill.leavesEdge(CallEdgePill.away(travelledDp, edge), CallEdgePill.away(projectedDp, edge))
        onEdge = !leaves
        return leaves
    }

    /** Le cadre du moment, de la vignette posée en [vignette] vers la pilule collée à son bord, à sa hauteur. */
    fun pose(vignette: DockRect, containerWidthDp: Float, containerHeightDp: Float): DockRect {
        val pill = CallEdgePill.frame(edge, vignette.y + vignette.height / 2f, containerWidthDp, containerHeightDp)
        return CallEdgePill.pose(vignette, pill, progress)
    }
}
