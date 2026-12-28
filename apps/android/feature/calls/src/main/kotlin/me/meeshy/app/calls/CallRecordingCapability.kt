package me.meeshy.app.calls

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.collectAsState
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoMap
import dagger.multibindings.IntoSet
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.onEach
import me.meeshy.feature.calls.R
import me.meeshy.sdk.call.CallRecordingController
import me.meeshy.sdk.call.CallRecordingHost
import me.meeshy.sdk.model.call.CallAction
import me.meeshy.sdk.model.call.CallChromeElement
import me.meeshy.sdk.model.call.CallTopBanner
import me.meeshy.sdk.model.call.CallTopBannerStack
import me.meeshy.sdk.model.call.CallState
import me.meeshy.sdk.model.call.CallVerticalEdge
import me.meeshy.ui.theme.MeeshySpacing
import javax.inject.Inject
import javax.inject.Singleton
import me.meeshy.ui.icons.MeeshyIcons

/**
 * L'appel en cours tel que le contrôleur d'enregistrement le lit ; mis à jour à chaque transition. Sa conversation
 * est celle où l'appel vit MAINTENANT ([CallConversationBinding], #19650) : un enregistrement fait après la bascule
 * vers le groupe des présents s'y rattache.
 */
@Singleton
class CallRecordingCallHost @Inject constructor(
    private val binding: CallConversationBinding,
) : CallRecordingHost {
    constructor() : this(CallConversationBinding())

    @Volatile
    override var recordingCallId: String? = null
        private set

    @Volatile
    override var isEstablished: Boolean = false
        private set

    @Volatile
    private var configuredConversationId: String? = null

    override val conversationId: String?
        get() {
            val callId = recordingCallId ?: return null
            val bound = binding.bound.value
            return bound.conversationId.takeIf { bound.callId == callId && it.isNotBlank() } ?: configuredConversationId
        }

    /** La conversation de l'appel à chaque pose et à chaque bascule. */
    val conversations: Flow<CallConversationBound> get() = binding.bound

    fun update(callId: String, conversationId: String, established: Boolean) {
        recordingCallId = callId.ifBlank { null }
        configuredConversationId = conversationId.ifBlank { null }
        isEstablished = established
    }

    fun clear() {
        recordingCallId = null
        configuredConversationId = null
        isEstablished = false
    }
}

/** Relie le cycle de vie de l'appel au contrôleur : l'appel établi autorise la demande, sa fin éteint tout. */
@Singleton
class CallRecordingFeatureController @Inject constructor(
    private val recording: CallRecordingController,
    private val host: CallRecordingCallHost,
) : CallFeatureController {
    init {
        recording.host = host
        // sans file d'attente : la capture apprend la bascule avant que la fin de l'appel ne l'efface
        host.conversations
            .filter { it.callId.isNotBlank() && it.conversationId.isNotBlank() }
            .onEach { recording.conversationMoved(it.callId, it.conversationId) }
            .launchIn(CoroutineScope(SupervisorJob() + Dispatchers.Unconfined))
    }

    override fun onTransition(previous: CallState, next: CallState, session: CallSessionInfo) {
        when (next) {
            is CallState.Ended, CallState.Idle -> end()
            else -> {
                host.update(session.callId, session.config.conversationId, established = next is CallState.Connected)
                if (next is CallState.Connected && previous !is CallState.Connected) recording.verifyRegime()
            }
        }
    }

    override fun onCleared() = end()

    private fun end() {
        recording.callEnded()
        host.clear()
    }
}

/**
 * Le bouton Enregistrer de la pilule. Au repos il ouvre le panneau (le choix audio / vidéo) ; pendant
 * une demande ou un enregistrement, il l'arrête d'un toucher. Absent tant que l'appel n'est pas établi
 * ou que l'appareil ne sait pas capter.
 */
@Singleton
class CallRecordingActionHandler @Inject constructor(
    private val recording: CallRecordingController,
) : CallActionHandler {
    override fun present(state: CallUiState): CallActionPresentation? {
        val active = recording.state.value.phase.isActive
        if (!active && !recording.mayRequest()) return null
        return CallActionPresentation(
            icon = if (active) MeeshyIcons.StopCircle else MeeshyIcons.Record,
            labelRes = if (active) R.string.call_recording_stop else R.string.call_recording_start,
            isActive = active,
            captionRes = R.string.call_recording_caption,
            isDestructive = true,
        )
    }

    override fun perform() {
        if (recording.state.value.phase.isActive) recording.stop()
    }
}

/**
 * La capsule du haut ne dit que « Enregistrement en cours », chez tous (#24255) : la question, l'attente et les avis sont dans la
 * plaque de la barre du bas ([CallRecordingPlaqueBridge]). Elle arrive du haut et y repart (R2.10), et s'efface avec les
 * commandes de l'appel (`CallChromeElement.RecordingStatus`, iOS `showsStatus`, #13766) en montant avec l'en-tête (R3.6).
 */
@Singleton
class CallRecordingStatusOverlay @Inject constructor(
    private val recording: CallRecordingController,
) : CallOverlay {
    override val id: String = "call-recording-status"
    override val slot: CallOverlaySlot = CallOverlaySlot.TopBanner
    override val priority: Int = CallTopBannerStack.priority(CallTopBanner.Recording)

    @Composable
    override fun Content(context: CallOverlayContext) {
        val state by recording.state.collectAsState()
        val modifier = Modifier.padding(top = MeeshySpacing.sm).reportsTopBannerHeight(CallTopBanner.Recording)
        CallBannerPresence(CallRecordingPresenter.status(state.phase)) { shown ->
            CallChromeFade(
                isVisible = context.chrome.isVisible(CallChromeElement.RecordingStatus),
                onRevive = context.onChromeRevive,
                stowsToward = CallVerticalEdge.Top,
                edgeMargin = CallTopBannerStack.HEADER_ROW_CLEARANCE_DP.dp,
            ) {
                CallRecordingStatusPill(
                    text = stringResource(shown.textRes),
                    stopWord = stringResource(shown.stopWordRes),
                    stopLabel = stringResource(shown.stopLabelRes),
                    onStop = { recording.stop() },
                    modifier = modifier,
                )
            }
        }
    }
}

@Module
@InstallIn(SingletonComponent::class)
interface CallRecordingCapabilityModule {
    @Binds
    @IntoSet
    fun bindRecordingFeatureController(impl: CallRecordingFeatureController): CallFeatureController

    @Binds
    @IntoSet
    fun bindRecordingStatusOverlay(impl: CallRecordingStatusOverlay): CallOverlay

    @Binds
    fun bindRecordingConsentPoster(impl: AndroidCallRecordingConsentPoster): CallRecordingConsentPoster

    @Binds
    @IntoMap
    @CallActionKey(CallAction.Recording)
    fun bindRecordingActionHandler(impl: CallRecordingActionHandler): CallActionHandler
}
