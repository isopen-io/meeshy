package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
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
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.call.RingIceServers
import me.meeshy.sdk.model.call.CallCue
import me.meeshy.sdk.model.call.CallEndReason
import me.meeshy.sdk.model.call.CallEndedSignal
import me.meeshy.sdk.model.call.CallEvent
import me.meeshy.sdk.model.call.CallInitiateAck
import me.meeshy.sdk.model.call.CallInitiateResult
import me.meeshy.sdk.model.call.CallJoinResult
import me.meeshy.sdk.model.call.CallQualitySample
import me.meeshy.sdk.model.call.CallSound
import me.meeshy.sdk.model.call.TelecomConnectionState
import me.meeshy.sdk.model.call.TelecomConnectionUpdate
import me.meeshy.sdk.model.call.TelecomDisconnectCause
import me.meeshy.sdk.model.call.WaitingCall
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.AppStatePresenceReporter
import me.meeshy.sdk.socket.CallSignalManager
import org.junit.After
import org.junit.Before
import org.junit.Test

/**
 * #25581, #26188 — un autre appareil du compte a refusé l'appel (push `call_cancel` `reason=declined_elsewhere`, ou
 * `call:ended` `rejected` par la socket, quelle que soit la première arrivée) : la sonnerie tenue ici s'éteint en refus,
 * jamais en manqué, et rien ne part sur le réseau.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CallViewModelDeclinedElsewhereTest {

    private val dispatcher = UnconfinedTestDispatcher()
    private val signalManager: CallSignalManager = mockk(relaxed = true)
    private val coordinator: WebRtcCallCoordinator = mockk(relaxed = true)
    private val sessionRepository: SessionRepository = mockk(relaxed = true)
    private val timer = ManualTurnTimer()
    private val ringIce = RingIceServers()
    private val events = MutableSharedFlow<CallEvent>(extraBufferCapacity = 16)
    private val endedCalls = MutableSharedFlow<CallEndedSignal>(extraBufferCapacity = 16)
    private val incomingOffers = MutableSharedFlow<WaitingCall>(extraBufferCapacity = 16)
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
    private val telecomReports = mutableListOf<TelecomConnectionUpdate>()
    private val incoming = CallConfig(
        peerId = "ada", peerName = "Ada", isVideo = true, isOutgoing = false, conversationId = "conv-1", callId = "in-1",
    )

    @Before
    fun setUp() {
        Dispatchers.setMain(dispatcher)
        every { signalManager.events } returns events
        every { signalManager.incomingOffers } returns incomingOffers
        every { signalManager.endedCalls } returns endedCalls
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
            override fun report(update: TelecomConnectionUpdate) {
                telecomReports += update
            }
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

    private fun declinedElsewhere(id: String) = CallEndedSignal(id, CallEvent.Reject, declinedElsewhere = true)

    private fun rejectedBySocket(id: String) = CallEndedSignal(id, CallEvent.RemoteReject)

    private fun assertEndedAsRejectedOnce(vm: CallViewModel) {
        assertThat(vm.state.value.status).isEqualTo(CallStatus.ENDED)
        assertThat(vm.state.value.endReason).isEqualTo(CallEndReason.Rejected)
        val disconnects = telecomReports.filter { it.state == TelecomConnectionState.Disconnected }
        assertThat(disconnects).containsExactly(
            TelecomConnectionUpdate(TelecomConnectionState.Disconnected, TelecomDisconnectCause.Rejected),
        )
        verifyNothingOnTheWire()
    }

    private fun verifyNothingOnTheWire() {
        verify(exactly = 0) { signalManager.emitEnd(any(), any()) }
        verify(exactly = 0) { signalManager.emitEndAcked(any(), any(), any()) }
        verify(exactly = 0) { signalManager.emitLeave(any()) }
        verify(exactly = 0) { signalManager.emitAnalytics(any(), any()) }
    }

    @Test
    fun `an incoming ring declined elsewhere ends as rejected, never missed, and says nothing`() = runTest {
        val vm = vm().also { it.start(incoming) }

        endedCalls.emit(declinedElsewhere("in-1"))

        assertThat(vm.state.value.status).isEqualTo(CallStatus.ENDED)
        assertThat(vm.state.value.endReason).isEqualTo(CallEndReason.Rejected)
        assertThat(telecomReports.last())
            .isEqualTo(TelecomConnectionUpdate(TelecomConnectionState.Disconnected, TelecomDisconnectCause.Rejected))
        verifyNothingOnTheWire()
    }

    @Test
    fun `the socket frame arriving alone ends an incoming ring as rejected and says nothing`() = runTest {
        val vm = vm().also { it.start(incoming) }

        endedCalls.emit(rejectedBySocket("in-1"))

        assertEndedAsRejectedOnce(vm)
    }

    @Test
    fun `the socket frame first and the push after end the ring as rejected once`() = runTest {
        val vm = vm().also { it.start(incoming) }

        endedCalls.emit(rejectedBySocket("in-1"))
        endedCalls.emit(declinedElsewhere("in-1"))

        assertEndedAsRejectedOnce(vm)
    }

    @Test
    fun `the push first and the socket frame after end the ring as rejected once`() = runTest {
        val vm = vm().also { it.start(incoming) }

        endedCalls.emit(declinedElsewhere("in-1"))
        endedCalls.emit(rejectedBySocket("in-1"))

        assertEndedAsRejectedOnce(vm)
    }

    @Test
    fun `a rejected frame on a call already answered here stays a remote hang-up`() = runTest {
        val vm = vm().also { it.start(incoming) }
        vm.accept()

        endedCalls.emit(rejectedBySocket("in-1"))

        assertThat(vm.state.value.status).isEqualTo(CallStatus.ENDED)
        assertThat(vm.state.value.endReason).isEqualTo(CallEndReason.Remote)
    }

    @Test
    fun `a call already answered here is not taken back by a decline made elsewhere`() = runTest {
        val vm = vm().also { it.start(incoming) }
        vm.accept()

        endedCalls.emit(declinedElsewhere("in-1"))

        assertThat(vm.state.value.status).isEqualTo(CallStatus.CONNECTING)
    }

    @Test
    fun `a decline made elsewhere retires the waiting banner without ending it`() = runTest {
        val vm = vm().also { it.start(incoming) }
        incomingOffers.emit(
            WaitingCall(callId = "call-77", callerId = "bob", callerName = "Bob", isVideo = false, conversationId = "conv-2"),
        )
        assertThat(vm.state.value.waitingBanner).isNotNull()

        endedCalls.emit(declinedElsewhere("call-77"))

        assertThat(vm.state.value.waitingBanner).isNull()
        assertThat(vm.state.value.status).isEqualTo(CallStatus.INCOMING)
        verifyNothingOnTheWire()
    }
}
