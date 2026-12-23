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
import me.meeshy.app.calls.endProposes
import me.meeshy.sdk.model.call.CallReducedEnding
import me.meeshy.sdk.model.call.CallReducedPresence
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
internal fun rememberCallFarewell(
    status: CallStatus,
    vignetteShown: Boolean,
    reduceMotion: Boolean,
    endProposes: Boolean = false,
): CallFarewell {
    var wasShowing by remember { mutableStateOf(false) }
    var step by remember { mutableStateOf(FarewellStep.Reading) }
    val ended = status == CallStatus.ENDED
    val keeps = CallReducedEnding.keepsFarewell(wasShowing, vignetteShown, ended, endProposes)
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
    reducedCall: ReducedCall,
    callStatus: CallStatus,
    callViewModel: CallViewModel,
    navController: NavHostController,
    tier: CallVignetteTier,
    onTierChange: (CallVignetteTier) -> Unit,
) {
    val vignetteShown = reducedCall.presence == CallReducedPresence.Vignette
    val endProposes = callStatus == CallStatus.ENDED && callViewModel.endProposes()
    val farewell = rememberCallFarewell(callStatus, vignetteShown, FeedOverlayTransition.reduceMotion, endProposes)
    if (vignetteShown || farewell.shown) {
        MinimizedCallVignette(callViewModel, navController, tier, onTierChange, reducedCall, farewell = farewell.takeIf { it.shown })
    }
}

/**
 * Settle a call that ended while minimised: [CallScreen]'s own auto-dismiss only runs while it is composed, so an ended
 * call left in the pill would strand the Activity-scoped FSM in ENDED and block the next call. The pill has already
 * vanished (ENDED is not a pill status); this only resets the state machine, after the vignette's farewell.
 *
 * #25692 — une fin qui PROPOSE (« Réessayer », « Laisser un message ») ne se règle pas à la tenue courte : la vignette
 * ne dit pas la fin, l'écran de fin se REPREND, et c'est lui qui tient 12 s puis ferme (le web : `bubbleOwnsEnd`).
 */
@Composable
internal fun SettleEndedMinimisedCall(
    callStatus: CallStatus,
    onCallScreen: Boolean,
    callViewModel: CallViewModel,
    navController: NavHostController,
) {
    SettleEndedCall(
        callStatus = callStatus,
        onCallScreen = onCallScreen,
        endProposes = { callViewModel.endProposes() },
        onReopen = { navController.navigate(CallRoute.reopen(callViewModel.activeConfig)) { launchSingleTop = true } },
        onSettle = { callViewModel.dismiss() },
    )
}

/**
 * La règle de [SettleEndedMinimisedCall], sans l'appel ni la navigation : l'écran de fin se reprend UNE fois par fin, et
 * seulement s'il ne l'a pas déjà montrée — vue (reprise, ou fin sur le plein écran) puis quittée sans fermer, l'appel se
 * règle comme tout autre. La reprise se réarme dès que l'appel quitte
 * `ENDED`, jamais sur son identifiant : un échec d'initiation n'en a pas, et deux échecs de suite le partageraient vide.
 */
@Composable
internal fun SettleEndedCall(
    callStatus: CallStatus,
    onCallScreen: Boolean,
    endProposes: () -> Boolean,
    onReopen: () -> Unit,
    onSettle: () -> Unit,
) {
    var reopened by remember { mutableStateOf(false) }
    LaunchedEffect(callStatus, onCallScreen) {
        if (callStatus != CallStatus.ENDED) {
            reopened = false
            return@LaunchedEffect
        }
        if (onCallScreen) {
            reopened = true
            return@LaunchedEffect
        }
        if (!reopened && endProposes()) {
            reopened = true
            onReopen()
            return@LaunchedEffect
        }
        delay(CALL_ENDED_MINIMISED_SETTLE_MS)
        onSettle()
    }
}

/**
 * La tenue de `ENDED` du plein écran ([CallStatusLabelLaw.ENDED_AUTO_DISMISS_MILLIS]), la MÊME valeur : la loi d'adieu
 * ([CallReducedEnding]) est prouvée contre elle, donc l'adieu finit avant la remise à zéro.
 */
internal const val CALL_ENDED_MINIMISED_SETTLE_MS: Long = CallStatusLabelLaw.ENDED_AUTO_DISMISS_MILLIS
