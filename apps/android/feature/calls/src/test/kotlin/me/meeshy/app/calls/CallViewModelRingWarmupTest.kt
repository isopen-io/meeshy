package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.every
import io.mockk.coVerify
import me.meeshy.sdk.call.RingIceServers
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
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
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
 * #24456 — l'appelé préchauffe pendant la sonnerie : pair ouvert avec les relais reçus, `call:join` de sonnerie (accusé 6 s,
 * un nouvel essai), offre retenue. Le décroché ne fait plus d'aller-retour : il prend le pair et répond. Rien d'autre que
 * le join ne part avant le décroché ; un refus dit `rejected`, un autre appareil qui a décroché libère pair et caméra.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CallViewModelRingWarmupTest {

    private val dispatcher = UnconfinedTestDispatcher()
    private val signalManager: CallSignalManager = mockk(relaxed = true)
    private val coordinator: WebRtcCallCoordinator = mockk(relaxed = true)
    private val sessionRepository: SessionRepository = mockk(relaxed = true)
    private val timer = ManualTurnTimer()
    private val ringIce = RingIceServers()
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
    private val ringRelay = listOf(SocketIceServer(urls = listOf("turn:ring"), username = "u", credential = "p"))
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
        every { signalManager.socketConnected } returns MutableStateFlow(true)
        every { signalManager.isSocketConnected } returns true
        every { sessionRepository.currentUser } returns MutableStateFlow(mockk { every { id } returns "me" })
        every { coordinator.warmIncoming(any(), any(), any(), any(), any()) } returns true
        every { coordinator.hasWarmPair(any()) } returns true
        coEvery { signalManager.emitRingJoinAwaitingAck(any()) } coAnswers {
            CompletableDeferred<CallJoinResult>().also(ringAcks::addLast).await()
        }
        coEvery { signalManager.emitJoinAwaitingAck(any()) } coAnswers {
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
    )

    private fun startIncomingWith(vararg ring: CallJoinResult): CallViewModel = vm().also {
        it.start(incoming)
        ring.forEach { result -> ringAcks.removeFirst().complete(result) }
    }

    private fun answerOpenedOnce(servers: List<SocketIceServer>) = verify(exactly = 1) {
        coordinator.startIncoming(
            scope = any(), callId = "in-1", iceServers = servers, peerId = "ada", selfId = any(), isVideo = true,
            onMediaConnected = any(), onMediaStalled = any(), speakerOn = any(), conversationId = "conv-1",
        )
    }

    @Test
    fun `a ringing call opens its pair with the rung relays and joins the room, and sends nothing else`() {
        ringIce.remember("in-1", ringRelay)

        vm().start(incoming)

        verify(exactly = 1) { coordinator.warmIncoming(any(), "in-1", ringRelay, "ada", "me") }
        coVerify(exactly = 1) { signalManager.emitRingJoinAwaitingAck("in-1") }
        coVerify(exactly = 0) { signalManager.emitJoinAwaitingAck(any()) }
        verify(exactly = 0) { signalManager.emitJoin(any()) }
        coVerify(exactly = 0) { signalManager.emitAnswerAcked(any(), any(), any(), any(), any()) }
        coVerify(exactly = 0) { signalManager.emitOfferAcked(any(), any(), any(), any(), any()) }
        verify(exactly = 0) { signalManager.emitEnd(any(), any()) }
        verify(exactly = 0) { signalManager.emitEndAcked(any(), any(), any()) }
        verify(exactly = 0) { coordinator.startIncoming(any(), any(), any(), any(), any(), any(), any(), any(), any(), any()) }
    }

    @Test
    fun `an answer after the ring join took its ack opens the media at once, with no second join`() {
        ringIce.remember("in-1", ringRelay)
        val vm = startIncomingWith(CallJoinResult.Success(ackRelay))

        vm.accept()

        coVerify(exactly = 0) { signalManager.emitJoinAwaitingAck(any()) }
        verify(exactly = 1) { signalManager.emitJoin("in-1") }
        answerOpenedOnce(ackRelay)
    }

    @Test
    fun `an old gateway that serves no relays at the join still opens the call with the rung ones`() {
        ringIce.remember("in-1", ringRelay)
        val vm = startIncomingWith(CallJoinResult.Success(emptyList()))

        vm.accept()

        coVerify(exactly = 0) { signalManager.emitJoinAwaitingAck(any()) }
        answerOpenedOnce(ringRelay)
    }

    @Test
    fun `an answer before the ring join took its ack joins the way it always did`() {
        val vm = vm().also { it.start(incoming) }

        vm.accept()

        coVerify(exactly = 1) { signalManager.emitJoinAwaitingAck("in-1") }
        verify(exactly = 0) { coordinator.startIncoming(any(), any(), any(), any(), any(), any(), any(), any(), any(), any()) }

        answerAcks.removeFirst().complete(CallJoinResult.Success(ackRelay))

        answerOpenedOnce(ackRelay)
    }

    @Test
    fun `a lost ring ack is retried once, then the answer joins again and the failure shows if it fails too`() {
        val vm = startIncomingWith(CallJoinResult.Failure("no join ack"), CallJoinResult.Failure("no join ack"))

        coVerify(exactly = 2) { signalManager.emitRingJoinAwaitingAck("in-1") }

        vm.accept()
        answerAcks.removeFirst().complete(CallJoinResult.Failure("no join ack"))

        coVerify(exactly = 1) { signalManager.emitJoinAwaitingAck("in-1") }
        assertThat(vm.state.value.endReason).isNotNull()
    }

    @Test
    fun `a warm pair that vanished before the answer falls back on the ordinary join`() {
        every { coordinator.hasWarmPair(any()) } returns false
        val vm = startIncomingWith(CallJoinResult.Success(ackRelay))

        vm.accept()

        coVerify(exactly = 1) { signalManager.emitJoinAwaitingAck("in-1") }
    }

    @Test
    fun `a refusal says rejected and releases the pair`() {
        val vm = startIncomingWith(CallJoinResult.Success(ackRelay))

        vm.decline()

        verify(exactly = 1) { signalManager.emitEndAcked("in-1", "rejected", any()) }
        verify(atLeast = 1) { coordinator.end() }
    }

    @Test
    fun `another device answering releases the pair and the camera here without ending anything`() {
        startIncomingWith(CallJoinResult.Success(ackRelay))

        check(events.tryEmit(CallEvent.RemoteHangUp))

        verify(atLeast = 1) { coordinator.end() }
        verify(exactly = 0) { signalManager.emitEnd(any(), any()) }
        verify(exactly = 0) { signalManager.emitEndAcked(any(), any(), any()) }
    }

    /**
     * Sous `runTest` : une exception non rattrapée de `viewModelScope` est rendue À CE témoin. Sans accusé d'initiation
     * stubé, le mock relâché rendait une `CallInitiateResult` d'aucune branche ; l'exception partait dans le collecteur
     * global et faisait tomber le premier `runTest` de la classe suivante (CallViewModelTest, run 50399808068).
     */
    @Test
    fun `an outgoing call is never warmed`() = runTest {
        vm().start(incoming.copy(isOutgoing = true, callId = ""))

        verify(exactly = 0) { coordinator.warmIncoming(any(), any(), any(), any(), any()) }
        coVerify(exactly = 0) { signalManager.emitRingJoinAwaitingAck(any()) }
    }
}
