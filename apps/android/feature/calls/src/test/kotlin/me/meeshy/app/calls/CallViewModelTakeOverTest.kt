package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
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
import me.meeshy.sdk.call.RingIceServers
import me.meeshy.sdk.model.call.CallCue
import me.meeshy.sdk.model.call.CallEvent
import me.meeshy.sdk.model.call.CallInitiateAck
import me.meeshy.sdk.model.call.CallInitiateResult
import me.meeshy.sdk.model.call.CallJoinResult
import me.meeshy.sdk.model.call.CallQualitySample
import me.meeshy.sdk.model.call.CallSound
import me.meeshy.sdk.model.call.SocketIceServer
import me.meeshy.sdk.model.call.TelecomConnectionUpdate
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.AppStatePresenceReporter
import me.meeshy.sdk.socket.CallSignalManager
import org.junit.After
import org.junit.Before
import org.junit.Test

/**
 * #26715 — rejoindre par un geste un appel en cours le déclare (`takeOver`), sans passer par la sonnerie. Le décroché,
 * le retour de socket et la reprise au lancement ne portent jamais la marque.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CallViewModelTakeOverTest {

    private val dispatcher = UnconfinedTestDispatcher()
    private val signalManager: CallSignalManager = mockk(relaxed = true)
    private val coordinator: WebRtcCallCoordinator = mockk(relaxed = true)
    private val sessionRepository: SessionRepository = mockk(relaxed = true)
    private val timer = ManualTurnTimer()
    private val ringIce = RingIceServers()
    private val takeOvers = CallTakeOverLedger()
    private val resumeLedger = CallResumeLedger()
    private val socketState = MutableStateFlow(true)
    private val events = MutableSharedFlow<CallEvent>(extraBufferCapacity = 16)
    private val ringAcks = ArrayDeque<CompletableDeferred<CallJoinResult>>()
    private val answerAcks = ArrayDeque<CompletableDeferred<CallJoinResult>>()
    private val appStatePresence: AppStatePresenceReporter = mockk {
        every { foreground } returns MutableStateFlow<Boolean?>(null)
    }
    private val silentTimer = object : CallWaitingTimer, CallQualityResetTimer, CallReconnectBudget, CallConnectingWatchdog {
        override fun countdown(): Flow<Unit> = emptyFlow()
    }
    private val clock = object : CallClock {
        override fun nowMs(): Long = 0L
    }
    private val tones = object : CallToneController {
        override fun setLoop(sound: CallSound) = Unit
        override fun playCue(cue: CallCue) = Unit
        override fun release() = Unit
    }
    private val ackRelay = listOf(SocketIceServer(urls = listOf("turn:ack"), username = "u2", credential = "p2"))
    private val incoming = CallConfig(
        peerId = "ada", peerName = "Ada", isVideo = true, isOutgoing = false, conversationId = "conv-1", callId = "in-1",
    )

    @Before
    fun setUp() {
        Dispatchers.setMain(dispatcher)
        every { signalManager.events } returns events
        every { signalManager.incomingOffers } returns MutableSharedFlow()
        every { signalManager.endedCalls } returns MutableSharedFlow()
        every { signalManager.iceServersRefreshed } returns MutableSharedFlow()
        every { signalManager.callErrors } returns MutableSharedFlow<me.meeshy.sdk.model.call.CallErrorSignal>()
        every { signalManager.qualityAlerts } returns MutableSharedFlow()
        every { signalManager.screenCaptureAlerts } returns MutableSharedFlow()
        every { signalManager.translatedSegments } returns MutableSharedFlow()
        every { signalManager.mediaToggles } returns MutableSharedFlow()
        every { signalManager.participantArrivals } returns MutableSharedFlow()
        every { signalManager.participantLeft } returns MutableSharedFlow()
        every { signalManager.socketConnected } returns socketState
        every { signalManager.isSocketConnected } returns true
        every { sessionRepository.currentUser } returns MutableStateFlow(mockk { every { id } returns "me" })
        every { coordinator.warmIncoming(any(), any(), any(), any(), any()) } returns true
        every { coordinator.hasWarmPair(any()) } returns false
        coEvery { signalManager.emitRingJoinAwaitingAck(any()) } coAnswers {
            CompletableDeferred<CallJoinResult>().also(ringAcks::addLast).await()
        }
        coEvery { signalManager.emitJoinAwaitingAck(any(), any(), any()) } coAnswers {
            CompletableDeferred<CallJoinResult>().also(answerAcks::addLast).await()
        }
        coEvery { signalManager.emitInitiate(any(), any()) } returns
            CallInitiateResult.Success(CallInitiateAck(callId = "out-1"))
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    private fun vm() = CallViewModel(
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
        CallWatchdogsController(signalManager, object : CallHeartbeatTicker { override val beats: Flow<Unit> = emptyFlow() }, silentTimer, silentTimer),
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
        CallTurnCredentialsController(signalManager, timer),
        testGroupTitleWording,
        CallEndReconciler(signalManager),
        CallTeardownController(emptySet()),
        ringIceServers = ringIce,
        ringWarmup = CallRingWarmupController(signalManager, ringIce),
        resumeLedger = resumeLedger,
        takeOvers = takeOvers,
    )

    @Test
    fun `a rejoin gesture joins with takeOver and never as a ring`() {
        takeOvers.declare("in-1")
        val vm = vm().also { it.start(incoming) }

        vm.accept()

        coVerify(exactly = 1) { signalManager.emitJoinAwaitingAck("in-1", takeOver = true) }
        coVerify(exactly = 0) { signalManager.emitRingJoinAwaitingAck(any()) }
        verify(exactly = 0) { signalManager.emitJoin(any()) }
    }

    @Test
    fun `the pickup of a ringing call carries no takeOver`() {
        val vm = vm().also { it.start(incoming) }

        vm.accept()

        coVerify(exactly = 1) { signalManager.emitRingJoinAwaitingAck("in-1") }
        coVerify(exactly = 1) { signalManager.emitJoinAwaitingAck("in-1", takeOver = false) }
        coVerify(exactly = 0) { signalManager.emitJoinAwaitingAck(any(), any(), takeOver = true) }
    }

    @Test
    fun `the call resumed at launch carries no takeOver`() {
        resumeLedger.begin("in-1")
        val vm = vm().also { it.start(incoming) }

        vm.accept()

        coVerify(exactly = 1) { signalManager.emitJoinAwaitingAck("in-1", takeOver = false) }
        coVerify(exactly = 0) { signalManager.emitJoinAwaitingAck(any(), any(), takeOver = true) }
    }

    @Test
    fun `the socket return of a rejoined call carries no takeOver`() {
        takeOvers.declare("in-1")
        val vm = vm().also { it.start(incoming) }
        vm.accept()
        answerAcks.removeFirst().complete(CallJoinResult.Success(ackRelay))

        socketState.value = false
        socketState.value = true

        coVerify(exactly = 1) { signalManager.emitJoinAwaitingAck(any(), any(), takeOver = true) }
        coVerify(exactly = 1) { signalManager.emitJoinAwaitingAck("in-1", mediaConnectionKept = false, takeOver = false) }
    }

    @Test
    fun `a gesture declared for another call marks nothing`() {
        takeOvers.declare("other")
        val vm = vm().also { it.start(incoming) }

        vm.accept()

        coVerify(exactly = 1) { signalManager.emitJoinAwaitingAck("in-1", takeOver = false) }
        assertThat(takeOvers.consume("other")).isFalse()
    }

    @Test
    fun `a gesture the call screen does not take is forgotten`() {
        val vm = vm().also { it.start(incoming) }
        takeOvers.declare("in-2")

        vm.start(incoming.copy(peerId = "bob", callId = "in-2"))

        assertThat(takeOvers.consume("in-2")).isFalse()
    }
}
