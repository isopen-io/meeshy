package me.meeshy.app.calls

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dagger.hilt.android.lifecycle.HiltViewModel
import me.meeshy.feature.calls.R
import me.meeshy.sdk.call.CallRecordingController
import me.meeshy.sdk.model.call.CallRecordingKind
import me.meeshy.sdk.model.call.CallRecordingPhase
import me.meeshy.sdk.model.call.CallRecordingPlaques
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import javax.inject.Inject

/**
 * #24265 — la demande d'enregistrement quand l'écran d'appel n'est pas en grand (capsule, vignette, autre écran), miroir de
 * iOS `CallRecordingConsentAway` (#24226) : une feuille posée sur toute l'app, comme la question de position. En plein écran,
 * elle reste dans la plaque de la barre du bas ([CallRecordingPlaqueBridge]). Fail-closed : fermer la feuille ne répond RIEN, et sans réponse
 * rien ne s'enregistre (la passerelle expire la demande). La notification d'arrière-plan : [CallRecordingConsentNotifier].
 */
internal object CallRecordingConsentAway {
    data class Question(val recordingId: String, val requesterName: String, val kind: CallRecordingKind)

    fun question(
        phase: CallRecordingPhase,
        kind: CallRecordingKind,
        requesterName: String,
        callReduced: Boolean,
        dismissedRecordingId: String?,
    ): Question? {
        if (!callReduced || !CallRecordingPresenter.asksConsent(phase)) return null
        val recordingId = phase.recordingId?.takeIf { it.isNotEmpty() && it != dismissedRecordingId } ?: return null
        return Question(recordingId, requesterName, kind)
    }
}

@HiltViewModel
class CallRecordingConsentAwayViewModel @Inject constructor(
    private val recording: CallRecordingController,
    private val notifier: CallRecordingConsentNotifier,
    private val plaques: CallRecordingPlaqueBridge,
) : ViewModel() {
    val state = recording.state

    fun answer(accepted: Boolean) {
        recording.answer(accepted)
    }

    fun onAppActive(active: Boolean) = notifier.onAppActive(active)

    fun onParticipantNames(names: Map<String, String>) {
        notifier.onParticipantNames(names)
        plaques.onParticipantNames(names)
    }
}

/**
 * Monté UNE fois à la racine (`MeeshyApp`), au-dessus de la navigation : présente la feuille quand l'appel est réduit
 * ([callReduced]) et remet au notifieur ce que seule l'interface connaît — l'activité est-elle au premier plan (ni en
 * arrière-plan, ni en PiP, où la carte ne se touche pas) et l'annuaire de l'appel. Ne dessine rien d'autre.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CallRecordingConsentAwayHost(
    callReduced: Boolean,
    participantNames: Map<String, String>,
    viewModel: CallRecordingConsentAwayViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    var dismissedRecordingId by rememberSaveable { mutableStateOf<String?>(null) }
    ReportAppActive(viewModel)
    LaunchedEffect(viewModel, participantNames) { viewModel.onParticipantNames(participantNames) }
    val requesterName = state.phase.requesterName(participantNames)
    val question = CallRecordingConsentAway.question(state.phase, state.kind, requesterName, callReduced, dismissedRecordingId)
        ?: return
    ModalBottomSheet(
        onDismissRequest = { dismissedRecordingId = question.recordingId },
        containerColor = MeeshyPalette.Indigo950,
    ) {
        Box(Modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = MeeshySpacing.lg)) {
            CallRecordingConsentQuestion(question.requesterName, question.kind, onAnswer = viewModel::answer)
        }
    }
}

/** La question de la feuille : la même ligne que dans la plaque (iOS `CallPlaqueRow`), annoncée à TalkBack. */
@Composable
internal fun CallRecordingConsentQuestion(
    requesterName: String,
    kind: CallRecordingKind,
    onAnswer: (accepted: Boolean) -> Unit,
    modifier: Modifier = Modifier,
) {
    val who = requesterName.ifBlank { stringResource(R.string.call_recording_someone) }
    val ask = if (kind == CallRecordingKind.VIDEO) R.string.call_recording_ask_video else R.string.call_recording_ask
    val words = CallRecordingPlaques.Words(
        ask = stringResource(ask, who),
        waiting = stringResource(R.string.call_recording_waiting),
        accept = stringResource(R.string.call_recording_accept),
        refuse = stringResource(R.string.call_recording_refuse),
        cancel = stringResource(R.string.call_recording_cancel),
    )
    val plaque = CallRecordingPlaques.question(words)
    Box(modifier.semantics { liveRegion = LiveRegionMode.Assertive }) {
        CallPlaqueRow(plaque = plaque, tappable = false, onAnswer = onAnswer, onDismiss = {}, onTap = {})
    }
}

/**
 * Un observateur de cycle de vie, pas un état recomposé : il est appelé même activité arrêtée, recomposeur en pause.
 * L'activité détruite (l'appel gardé par son service) compte comme absente.
 */
@Composable
private fun ReportAppActive(viewModel: CallRecordingConsentAwayViewModel) {
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner, viewModel) {
        val lifecycle = owner.lifecycle
        viewModel.onAppActive(lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED))
        val observer = LifecycleEventObserver { source, _ ->
            viewModel.onAppActive(source.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED))
        }
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            viewModel.onAppActive(false)
        }
    }
}
