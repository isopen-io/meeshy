package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.Runs
import io.mockk.every
import io.mockk.just
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.model.call.CallCue
import me.meeshy.sdk.model.call.CallErrorSignal
import me.meeshy.sdk.model.call.CallJoinResult
import me.meeshy.sdk.model.call.CallQualitySample
import me.meeshy.sdk.model.call.CallSound
import me.meeshy.sdk.model.call.SocketIceServer
import me.meeshy.sdk.model.call.TelecomConnectionUpdate
import me.meeshy.sdk.model.call.WaitingCall
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.AppStatePresenceReporter
import me.meeshy.sdk.socket.CallSignalManager
import org.junit.After
import org.junit.Before
import org.junit.Test

/**
 * #24458 — l'appelé qui décroche avant l'offre (iOS `scheduleSdpOfferTimeout`) : l'écran le sait, l'offre appliquée l'efface,
 * une offre déjà retenue par le préchauffage n'arme rien, et sans offre l'appel finit à la borne, sans « Réessayer » : on ne rappelle pas un appel reçu (#25575).
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CallViewModelOfferWatchdogTest {

    private val dispatcher = UnconfinedTestDispatcher()
    private val signalManager: CallSignalManager = mockk(relaxed = true)
    private val coordinator: WebRtcCallCoordinator = mockk(relaxed = true)
    private val sessionRepository: SessionRepository = mockk(relaxed = true)
    private val acks = ArrayDeque<CompletableDeferred<CallJoinResult>>()
    private val offerWindow = MutableSharedFlow<Unit>(extraBufferCapacity = 4)
    private val applied = mutableListOf<(() -> Unit)?>()
    private val callErrors = MutableSharedFlow<CallErrorSignal>(extraBufferCapacity = 4)
    private val offers = MutableSharedFlow<WaitingCall>(extraBufferCapacity = 4)
    private val appStatePresence: AppStatePresenceReporter = mockk {
        every { foreground } returns MutableStateFlow<Boolean?>(null)
    }
    private val silentTimer = object : CallWaitingTimer, CallQualityResetTimer, CallReconnectBudget {
        override fun countdown(): Flow<Unit> = emptyFlow()
    }
    private val connectingWatchdog = object : CallConnectingWatchdog {
        override fun countdown(): Flow<Unit> = emptyFlow()
    }
    private val offerWatchdog = object : CallOfferWatchdog {
        override fun countdown(): Flow<Unit> = offerWindow
    }
    private val clock = object : CallClock {
        override fun nowMs(): Long = 0L
    }
    private val tones = object : CallToneController {
        override fun setLoop(sound: CallSound) = Unit
        override fun playCue(cue: CallCue) = Unit
        override fun release() = Unit
    }
    private val turn = listOf(SocketIceServer(urls = listOf("turn:relay"), username = "u", credential = "p"))
    private val incoming = CallConfig(
        peerId = "ada", peerName = "Ada", isVideo = true, isOutgoing = false, conversationId = "conv-1", callId = "in-1",
    )

    @Before
    fun setUp() {
        Dispatchers.setMain(dispatcher)
        every { signalManager.events } returns MutableSharedFlow()
        every { signalManager.incomingOffers } returns offers
        every { signalManager.endedCalls } returns MutableSharedFlow()
        every { signalManager.iceServersRefreshed } returns MutableSharedFlow()
        every { signalManager.callErrors } returns callErrors
        every { signalManager.qualityAlerts } returns MutableSharedFlow()
        every { signalManager.screenCaptureAlerts } returns MutableSharedFlow()
        every { signalManager.translatedSegments } returns MutableSharedFlow()
        every { signalManager.mediaToggles } returns MutableSharedFlow()
        every { signalManager.participantArrivals } returns MutableSharedFlow()
        every { signalManager.participantLeft } returns MutableSharedFlow()
        every { signalManager.socketConnected } returns MutableStateFlow(true)
        every { signalManager.isSocketConnected } returns true
        every { signalManager.accessoryRequestAnswered(any()) } returns false
        every { sessionRepository.currentUser } returns MutableStateFlow(mockk { every { id } returns "me" })
        every { coordinator.onRemoteOfferApplied = captureNullable(applied) } just Runs
        coEvery { signalManager.emitJoinAwaitingAck(any()) } coAnswers {
            CompletableDeferred<CallJoinResult>().also(acks::addLast).await()
        }
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    private fun vm(
        endReconciler: CallEndReconciler = CallEndReconciler(signalManager),
        ringGuard: CallRingGuarding = CallRingGuarding.Inert,
    ) = CallViewModel(
        signalManager, coordinator, sessionRepository,
        object : CallSecondsTicker { override val seconds: Flow<Unit> = emptyFlow() },
        tones,
        object : TelecomCallReporter {
            override fun report(update: TelecomConnectionUpdate) = Unit
            override fun release() = Unit
        },
        object : CallQualitySampler { override val samples: Flow<CallQualitySample> = emptyFlow() },
        appStatePresence,
        CallPeerIndicatorsController(signalManager, silentTimer, object : ScreenRecordingDetector {
            override val states: Flow<Boolean> = emptyFlow()
        }),
        CallWaitingController(signalManager, silentTimer, mockk(relaxed = true)),
        CallWatchdogsController(
            signalManager, object : CallHeartbeatTicker { override val beats: Flow<Unit> = emptyFlow() }, silentTimer, connectingWatchdog,
            offerWatchdog = offerWatchdog,
        ),
        CallAnalyticsController(signalManager, clock, InMemoryCallQualitySummaryStore(), silentAnalyticsSnapshots),
        CallExtensionPoints(
            controllers = CallFeatureControllerRegistry(emptySet()),
            overlays = CallOverlayRegistry(emptySet()),
            actions = CallActionDispatcher(emptyMap()),
            toasts = CallToastBus(clock),
            videoHealth = NoopCallVideoHealth(),
        ),
        mockk(relaxed = true),
        CallPeerVisualSource { emptyFlow() },
        recordingCallPreview(),
        silentTurnCredentials(signalManager),
        testGroupTitleWording,
        endReconciler,
        CallTeardownController(emptySet()),
        ringGuard = ringGuard,
    )

    private val joined = CallJoinResult.Success(turn)

    private fun answered(): CallViewModel = vm().also { vm ->
        vm.start(incoming)
        vm.accept()
    }

    private fun offerApplied() = applied.filterNotNull().last().invoke()

    @Test
    fun `a callee who answers without the offer is shown waiting for it`() {
        val vm = answered()

        assertThat(vm.state.value.status).isEqualTo(CallStatus.CONNECTING)
        assertThat(vm.state.value.isAwaitingPeerOffer).isTrue()
    }

    @Test
    fun `the applied offer reported by the coordinator clears the wait`() {
        val vm = answered()
        acks.removeFirst().complete(CallJoinResult.Success(turn))

        offerApplied()

        assertThat(vm.state.value.isAwaitingPeerOffer).isFalse()
        offerWindow.tryEmit(Unit)
        assertThat(vm.state.value.status).isEqualTo(CallStatus.CONNECTING)
    }

    @Test
    fun `an offer already held by the ring warm-up arms nothing`() {
        every { coordinator.hasBufferedOffer("in-1") } returns true
        val vm = answered()

        assertThat(vm.state.value.isAwaitingPeerOffer).isFalse()
        offerWindow.tryEmit(Unit)
        assertThat(vm.state.value.status).isEqualTo(CallStatus.CONNECTING)
    }

    @Test
    fun `an offer that never comes ends the incoming call without a retry, and the wire learns it once`() {
        val vm = answered()
        acks.removeFirst().complete(joined)

        check(offerWindow.tryEmit(Unit))

        assertThat(vm.state.value.status).isEqualTo(CallStatus.ENDED)
        assertThat(vm.state.value.canRetry).isFalse()
        assertThat(vm.state.value.isAwaitingPeerOffer).isFalse()
        verify(exactly = 1) { signalManager.emitEndAcked("in-1", null, any()) }
        verify(exactly = 0) { signalManager.emitEnd(any(), any()) }
    }
}
