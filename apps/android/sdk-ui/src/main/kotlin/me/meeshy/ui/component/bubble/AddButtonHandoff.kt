package me.meeshy.ui.component.bubble

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkHorizontally
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import me.meeshy.sdk.model.chat.ThreadSettleCurve
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.motion.HeldPresence
import me.meeshy.ui.motion.meeshyEnter
import me.meeshy.ui.motion.meeshyExit
import me.meeshy.ui.motion.rememberHeldPresence

/** La courbe de la pose du fil (#25181), pour ce qui se range pendant qu'un message arrive. */
internal val ThreadSettleEasing =
    CubicBezierEasing(ThreadSettleCurve.X1, ThreadSettleCurve.Y1, ThreadSettleCurve.X2, ThreadSettleCurve.Y2)

/** Le (+) d'une rangée, tenu le temps de sa sortie ; le message qui ARRIVE le fait paraître, l'ouverture du fil non. */
@Composable
internal fun rememberAddButtonPresence(showsAdd: Boolean): HeldPresence<Unit> =
    rememberHeldPresence(
        value = if (showsAdd) Unit else null,
        animateFirstAppearance = showsAdd && LocalThreadRowSettle.current.arrives,
    )

/**
 * Le (+) passe au message qui arrive (iOS #25457), comme les drapeaux d'une suite : il s'efface sous l'ancien
 * dernier message reçu au début de la pose et paraît sous le nouveau à la fin. Quand des pastilles le suivent
 * ([collapses]), sa place se referme pendant la pose au lieu de sauter.
 */
@Composable
internal fun AddButtonHandoff(presence: HeldPresence<Unit>, collapses: Boolean, button: @Composable () -> Unit) {
    if (presence.isGone) return
    val reduce = LocalReduceMotion.current
    val fade = fadeOut(tween(durationMillis = ThreadSettleCurve.LEAVE_MILLIS, easing = LinearEasing))
    val close = shrinkHorizontally(
        animationSpec = tween(durationMillis = ThreadSettleCurve.DURATION_MILLIS, easing = ThreadSettleEasing),
        shrinkTowards = Alignment.Start,
        clip = false,
    )
    AnimatedVisibility(
        visibleState = presence.visibleState,
        enter = meeshyEnter(
            reduce,
            fadeIn(
                tween(
                    durationMillis = ThreadSettleCurve.APPEAR_MILLIS,
                    delayMillis = ThreadSettleCurve.APPEAR_DELAY_MILLIS,
                    easing = LinearEasing,
                ),
            ),
        ),
        exit = meeshyExit(reduce, if (collapses) fade + close else fade),
        label = "add-reaction",
    ) { button() }
}
