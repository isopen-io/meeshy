package me.meeshy.app.chat

import androidx.compose.animation.core.Animatable
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.snapshots.Snapshot
import kotlinx.coroutines.flow.collectLatest
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import me.meeshy.sdk.model.reading.focal.FocalMetrics
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyMotionToken

internal enum class ChromeEdge { Top, Bottom }

/**
 * Escamotage d'un composant de chrome vers SON bord (iOS `EdgeHiddenChrome`) : il glisse de
 * [FocalMetrics.HiddenChrome.EDGE_TRAVEL] dp vers le bord (haut pour l'en-tête, bas pour la barre
 * de saisie) en se fondant, et revient d'une seule animation symétrique. Jamais un démontage :
 * la taille mesurée ne bouge pas. Touches coupées tant qu'il est masqué ; avec « Réduire les
 * animations », le fondu seul.
 */
internal object EdgeHiddenChrome {
    fun offsetDp(isHidden: Boolean, edge: ChromeEdge): Float {
        if (!isHidden) return 0f
        val travel = FocalMetrics.HiddenChrome.EDGE_TRAVEL.toFloat()
        return if (edge == ChromeEdge.Top) -travel else travel
    }

    fun opacity(isHidden: Boolean): Float = if (isHidden) FocalMetrics.HiddenChrome.OPACITY_END.toFloat() else 1f

    fun allowsHitTesting(isHidden: Boolean): Boolean = !isHidden
}

/**
 * [isHidden] n'est lu qu'à l'animation et au toucher, jamais en composition : basculer le chrome au début et à la fin de
 * chaque geste ne recompose pas l'écran qui le porte (#21924).
 */
@Composable
internal fun Modifier.hiddenTowardsEdge(isHidden: () -> Boolean, edge: ChromeEdge): Modifier {
    val reduceMotion = LocalReduceMotion.current
    val progress = remember { Animatable(if (Snapshot.withoutReadObservation(isHidden)) 1f else 0f) }
    val hidden by rememberUpdatedState(isHidden)
    val spec = remember(reduceMotion) { MeeshyMotion.spec<Float>(MeeshyMotionToken.Rise, reduceMotion) }
    LaunchedEffect(progress, spec) {
        snapshotFlow { hidden() }.collectLatest { now -> progress.animateTo(if (now) 1f else 0f, spec) }
    }
    val travelDp = EdgeHiddenChrome.offsetDp(isHidden = true, edge = edge)
    val endOpacity = EdgeHiddenChrome.opacity(isHidden = true)
    return graphicsLayer {
        translationY = if (reduceMotion) 0f else travelDp * density * progress.value
        alpha = (1f - progress.value * (1f - endOpacity)).coerceIn(0f, 1f)
    }.pointerInput(Unit) {
        awaitPointerEventScope {
            while (true) {
                val event = awaitPointerEvent(PointerEventPass.Initial)
                if (!EdgeHiddenChrome.allowsHitTesting(hidden())) event.changes.forEach { it.consume() }
            }
        }
    }
}
