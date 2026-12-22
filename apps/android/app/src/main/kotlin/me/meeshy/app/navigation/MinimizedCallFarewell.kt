package me.meeshy.app.navigation

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.navigation.NavHostController
import kotlinx.coroutines.delay
import me.meeshy.app.calls.CallStatus
import me.meeshy.app.calls.CallViewModel
import me.meeshy.sdk.model.call.CallReducedEnding
import me.meeshy.sdk.model.call.CallStatusLabelLaw
import me.meeshy.sdk.model.call.CallVignetteTier

/**
 * #24395 — l'adieu de la vignette : [shown] tant qu'elle dit la fin, [leaving] une fois la lecture faite (elle se résorbe).
 * Une pose d'état en trois temps — lire, résorber, partir — que l'hôte lit sans la rejouer.
 */
internal data class CallFarewell(val shown: Boolean, val leaving: Boolean)

private enum class FarewellStep { Reading, Leaving, Gone }

/**
 * La vignette qu'on voyait quand l'appel s'est terminé garde sa place [CallReducedEnding.HOLD_MILLIS], puis se résorbe
 * [CallReducedEnding.exitMillis] (iOS `CallBubbleView.playFarewell`). Le tout tient dans la tenue de `ENDED` que
 * [SettleEndedMinimisedCall] respecte.
 */
@Composable
internal fun rememberCallFarewell(status: CallStatus, vignetteShown: Boolean, reduceMotion: Boolean): CallFarewell {
    var wasShowing by remember { mutableStateOf(false) }
    var step by remember { mutableStateOf(FarewellStep.Reading) }
    val ended = status == CallStatus.ENDED
    val keeps = CallReducedEnding.keepsFarewell(wasShowing, vignetteShown, ended)
    SideEffect { if (!ended) wasShowing = vignetteShown }
    LaunchedEffect(keeps) {
        step = FarewellStep.Reading
        if (!keeps) return@LaunchedEffect
        delay(CallReducedEnding.HOLD_MILLIS)
        step = FarewellStep.Leaving
        delay(CallReducedEnding.exitMillis(reduceMotion).toLong())
        step = FarewellStep.Gone
    }
    return CallFarewell(shown = keeps && step != FarewellStep.Gone, leaving = keeps && step == FarewellStep.Leaving)
}

/**
 * L'appel réduit en vignette, et sa fin : la vignette de l'appel vivant, puis celle qui dit « Appel terminé · durée »
 * pendant `ENDED` avant de se résorber vers son bord. Montée au même endroit pendant les deux, elle garde sa place.
 */
@Composable
internal fun CallReducedVignetteHost(
    callReduced: Boolean,
    callVignette: Boolean,
    callStatus: CallStatus,
    callViewModel: CallViewModel,
    navController: NavHostController,
    tier: CallVignetteTier,
    onTierChange: (CallVignetteTier) -> Unit,
) {
    val vignetteShown = callReduced && callVignette
    val farewell = rememberCallFarewell(callStatus, vignetteShown, FeedOverlayTransition.reduceMotion)
    if (vignetteShown || farewell.shown) {
        MinimizedCallVignette(callViewModel, navController, tier, onTierChange, farewell = farewell.takeIf { it.shown })
    }
}

/**
 * Settle a call that ended while minimised: [CallScreen]'s own auto-dismiss only runs while it is composed, so an ended
 * call left in the pill would strand the Activity-scoped FSM in ENDED and block the next call. The pill has already
 * vanished (ENDED is not a pill status); this only resets the state machine, after the vignette's farewell.
 */
@Composable
internal fun SettleEndedMinimisedCall(callStatus: CallStatus, onCallScreen: Boolean, callViewModel: CallViewModel) {
    LaunchedEffect(callStatus, onCallScreen) {
        if (callStatus == CallStatus.ENDED && !onCallScreen) {
            delay(CALL_ENDED_MINIMISED_SETTLE_MS)
            callViewModel.dismiss()
        }
    }
}

/**
 * La tenue de `ENDED` du plein écran ([CallStatusLabelLaw.ENDED_AUTO_DISMISS_MILLIS]), la MÊME valeur : la loi d'adieu
 * ([CallReducedEnding]) est prouvée contre elle, donc l'adieu finit avant la remise à zéro.
 */
internal const val CALL_ENDED_MINIMISED_SETTLE_MS: Long = CallStatusLabelLaw.ENDED_AUTO_DISMISS_MILLIS
