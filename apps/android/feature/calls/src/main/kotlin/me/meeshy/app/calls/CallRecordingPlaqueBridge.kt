package me.meeshy.app.calls

import android.content.Context
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch
import me.meeshy.feature.calls.R
import me.meeshy.sdk.call.CallRecordingController
import me.meeshy.sdk.model.call.CallPlaque
import me.meeshy.sdk.model.call.CallRecordingKind
import me.meeshy.sdk.model.call.CallRecordingNotice
import me.meeshy.sdk.model.call.CallRecordingPlaques
import me.meeshy.sdk.model.call.CallRecordingState

/** Les mots de la demande, de l'attente et des avis : le catalogue en production, des textes fixes dans les témoins. */
interface CallRecordingPlaqueWording {
    fun words(requesterName: String, kind: CallRecordingKind): CallRecordingPlaques.Words

    fun notice(notice: CallRecordingNotice): String
}

@Singleton
class AndroidCallRecordingPlaqueWording @Inject constructor(
    @ApplicationContext private val context: Context,
) : CallRecordingPlaqueWording {
    override fun words(requesterName: String, kind: CallRecordingKind): CallRecordingPlaques.Words =
        context.callRecordingWords(requesterName, kind)

    override fun notice(notice: CallRecordingNotice): String =
        context.getString(CallRecordingPresenter.noticeRes(notice))
}

/**
 * Les mots de la demande, en UN site (iOS `CallRecordingCopy`) : la plaque, la feuille hors de l'écran d'appel et la
 * notification d'arrière-plan disent la même phrase. Un demandeur sans nom se lit « un participant ».
 */
internal fun Context.callRecordingWords(requesterName: String, kind: CallRecordingKind): CallRecordingPlaques.Words {
    val who = requesterName.ifBlank { getString(R.string.call_recording_someone) }
    val ask = if (kind == CallRecordingKind.VIDEO) R.string.call_recording_ask_video else R.string.call_recording_ask
    return CallRecordingPlaques.Words(
        ask = getString(ask, who),
        waiting = getString(R.string.call_recording_waiting),
        accept = getString(R.string.call_recording_accept),
        refuse = getString(R.string.call_recording_refuse),
        cancel = getString(R.string.call_recording_cancel),
    )
}

/**
 * #24230 — miroir de iOS `CallRecordingPlaqueBridge` : la question, l'attente et les avis vont dans la plaque de la barre
 * du bas. Ce pont suit LUI-MÊME l'enregistrement, pas la composition : une demande arrivée pendant que l'écran d'appel est
 * réduit attend dans la file au lieu de se perdre. Une plaque n'est reposée que si elle change (une plaque répondue ne
 * ressuscite pas) ; devenue sans objet, elle quitte la file. Sans réponse, rien ne s'enregistre.
 */
@Singleton
class CallRecordingPlaqueBridge internal constructor(
    private val recording: CallRecordingController,
    private val toasts: CallToastBus,
    private val wording: CallRecordingPlaqueWording,
    private val host: CallRecordingCallHost,
    scope: CoroutineScope,
) : CallFeatureController {
    @Inject
    constructor(
        recording: CallRecordingController,
        toasts: CallToastBus,
        wording: CallRecordingPlaqueWording,
        host: CallRecordingCallHost,
    ) : this(recording, toasts, wording, host, CoroutineScope(SupervisorJob() + Dispatchers.Default))

    private val participantNames = MutableStateFlow<Map<String, String>>(emptyMap())
    private var shownConsent: Pair<String?, CallPlaque?> = null to null
    private var shownWaiting: Pair<String?, CallPlaque?> = null to null

    init {
        scope.launch {
            combine(recording.state, participantNames) { state, names -> state to names }.collect { (state, names) ->
                try {
                    project(state, names)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (failure: Exception) {
                    // une ressource illisible ne doit pas éteindre le suivi
                }
            }
        }
    }

    /** L'annuaire de l'appel, que seule l'interface connaît : la question nomme qui demande. */
    fun onParticipantNames(names: Map<String, String>) {
        participantNames.value = names
    }

    private fun project(state: CallRecordingState, names: Map<String, String>) {
        val phase = state.phase
        val words = wording.words(phase.requesterName(names), state.kind)
        val inCall = host.recordingCallId != null
        val consent = phase.recordingId to CallRecordingPlaques.consent(phase, words)?.takeIf { inCall }
        if (consent != shownConsent) {
            shownConsent = consent
            show(CallRecordingPlaques.CONSENT_ID, consent.second) { accepted -> recording.answer(accepted) }
        }
        val waiting = phase.recordingId to CallRecordingPlaques.waiting(phase, words)?.takeIf { inCall }
        if (waiting != shownWaiting) {
            shownWaiting = waiting
            show(CallRecordingPlaques.WAITING_ID, waiting.second) { recording.stop() }
        }
        val notice = state.notice ?: return
        if (inCall) toasts.post(CallRecordingPlaques.notice(wording.notice(notice)))
        recording.dismissNotice()
    }

    private fun show(id: String, plaque: CallPlaque?, onAnswer: (Boolean) -> Unit) {
        if (plaque == null) toasts.dismiss(id) else toasts.post(plaque, onAnswer)
    }
}

@Module
@InstallIn(SingletonComponent::class)
interface CallRecordingPlaqueBridgeModule {
    @Binds
    @IntoSet
    fun bindRecordingPlaqueBridge(impl: CallRecordingPlaqueBridge): CallFeatureController

    @Binds
    fun bindRecordingPlaqueWording(impl: AndroidCallRecordingPlaqueWording): CallRecordingPlaqueWording
}
