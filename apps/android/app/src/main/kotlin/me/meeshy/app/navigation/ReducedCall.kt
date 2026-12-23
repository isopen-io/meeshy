package me.meeshy.app.navigation

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavBackStackEntry
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import me.meeshy.app.calls.CallBannerReduction
import me.meeshy.app.calls.CallPictureInPictureViewModel
import me.meeshy.app.calls.CallPillPresenter
import me.meeshy.app.calls.CallStatus
import me.meeshy.app.calls.CallViewModel
import me.meeshy.app.chat.ChatViewModel
import me.meeshy.sdk.model.call.CallReducedForm
import me.meeshy.sdk.model.call.CallReducedPresence
import me.meeshy.sdk.model.call.CallReducedShape
import me.meeshy.sdk.model.call.CallVignettePlacement

/**
 * #24160 — l'appel réduit : sa forme choisie ([shape]), ce que l'écran en montre ([presence] : une seule forme à la
 * fois) et la place de la vignette. La forme se choisit à la réduction (vidéo ⇒ vignette, audio ⇒ bandeau) et tient
 * jusqu'à la réouverture ; les gestes et la bannière entrante la changent.
 */
internal class ReducedCall(
    val shape: CallReducedShape,
    val presence: CallReducedPresence,
    val placement: CallVignettePlacement,
    val choose: (CallReducedShape) -> Unit,
    val place: (CallVignettePlacement) -> Unit,
) {
    fun answered(reduction: CallBannerReduction) = choose(
        if (reduction == CallBannerReduction.Vignette) CallReducedShape.Vignette else CallReducedShape.Pill,
    )
}

@Composable
internal fun rememberReducedCall(
    callViewModel: CallViewModel,
    callStatus: CallStatus,
    isReduced: Boolean,
    backStack: NavBackStackEntry?,
): ReducedCall {
    val isVideo by remember(callViewModel) { callViewModel.state.map { it.isVideoCall }.distinctUntilChanged() }
        .collectAsStateWithLifecycle(initialValue = callViewModel.state.value.isVideoCall)
    val identity by callViewModel.activeCallIdentity.collectAsStateWithLifecycle()
    val pipViewModel: CallPictureInPictureViewModel = rememberActivityViewModel()
    val inPip by pipViewModel.inPip.collectAsStateWithLifecycle()
    var chosen by rememberSaveable { mutableStateOf<CallReducedShape?>(null) }
    var trailing by rememberSaveable { mutableStateOf(true) }
    var fraction by rememberSaveable { mutableFloatStateOf(0f) }
    var onEdge by rememberSaveable { mutableStateOf(false) }
    // #24349 — la pilule de bord revient à la vignette quand l'appel rouvre ou se règle ; elle dit encore la fin.
    val ended = callStatus == CallStatus.ENDED
    LaunchedEffect(isReduced, ended) { if (!isReduced && !ended) onEdge = false }
    val live = CallPillPresenter.isMinimizable(callStatus)
    LaunchedEffect(isReduced, live) {
        if (!isReduced) chosen = null else if (chosen == null && live) chosen = CallReducedForm.reducedMode(isVideo)
    }
    val shape = if (!live) CallReducedShape.Pill else chosen ?: CallReducedForm.reducedMode(isVideo)
    val visibleConversation = backStack?.takeIf { it.destination.route == Routes.CHAT }
        ?.arguments?.getString(ChatViewModel.CONVERSATION_ID_ARG)
    return ReducedCall(
        shape = shape,
        presence = CallReducedPresence.resolve(
            shape = shape,
            isReduced = isReduced,
            isSystemPictureInPicture = inPip,
            isInCallConversation = live && CallReducedPresence.isInCallConversation(visibleConversation, identity.conversationId),
            isVideo = isVideo,
        ),
        placement = CallVignettePlacement(trailing, fraction, onEdge),
        choose = { chosen = it },
        place = {
            trailing = it.trailing
            fraction = it.verticalFraction
            onEdge = it.onEdge
        },
    )
}
