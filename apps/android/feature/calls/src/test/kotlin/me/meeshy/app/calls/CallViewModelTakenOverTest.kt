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
 * #26277 — un autre appareil du compte REPREND un appel déjà établi ici (`call:already-answered` marqué `takenOver`,
 * #26247) : l'appel se range aussitôt, médias et Telecom rendus, l'écran de fin dit qu'il continue ailleurs, sans
 * « Réessayer » ni signal de fin, et rien ne part sur le réseau. Sans la marque (serveur d'avant), l'appel établi tient.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CallViewModelTakenOverTest {

    private val dispatcher = UnconfinedTestDispatcher()
    private val signalManager: CallSignalManager = mockk(relaxed = true)
    private val coordinator: WebRtcCallCoordinator = mockk(relaxed = true)
    private val sessionRepository: SessionRepository = mockk(relaxed = true)
    private val ringIce = RingIceServers()
    private val events = MutableSharedFlow<CallEvent>(extraBufferCapacity = 16)
    private val endedCalls = MutableSharedFlow<CallEndedSignal>(extraBufferCapacity = 16)
    private val incomingOffers = MutableSharedFlow<WaitingCall>(extraBufferCapacity = 16)
    private val appStatePresence: AppStatePresenceReporter = mockk {
        every { foreground } returns MutableStateFlow<Boolean?>(null)
    }
    private val silentTimer = object : CallWaitingTimer, CallQualityResetTimer, CallReconnectBudget, CallConnectingWatchdog {
        override fun countdown(): Flow<Unit> = emptyFlow()
    }
    private val clock = object : CallClock {
        override fun nowMs(): Long = 0L
    }
    private val cues = mutableListOf<CallCue>()
    private val tones = object : CallToneController {
        override fun setLoop(sound: CallSound) = Unit
        override fun playCue(cue: CallCue) {
            cues += cue
        }
        override fun release() = Unit
    }
    private val telecomReports = mutableListOf<TelecomConnectionUpdate>()
    private val incoming = CallConfig(
        peerId = "ada", peerName = "Ada", isVideo = false, isOutgoing = false, conversationId = "conv-1", callId = "in-1",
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
        coEvery { signalManager.emitRingJoinAwaitingAck(any()) } coAnswers { CompletableDeferred<CallJoinResult>().await() }
        coEvery { signalManager.emitJoinAwaitingAck(any()) } coAnswers { CompletableDeferred<CallJoinResult>().await() }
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
        CallTurnCredentialsController(signalManager, ManualTurnTimer()),
        testGroupTitleWording,
        CallEndReconciler(signalManager),
        CallTeardownController(emptySet()),
        ringIceServers = ringIce,
        ringWarmup = CallRingWarmupController(signalManager, ringIce),
    )

    private fun connected(): CallViewModel = vm().also {
        it.start(incoming)
        it.onSignal(CallEvent.LocalAnswer)
        it.onSignal(CallEvent.MediaConnected)
        assertThat(it.state.value.status).isEqualTo(CallStatus.CONNECTED)
    }

    private fun reconnecting(): CallViewModel = connected().also {
        it.onSignal(CallEvent.ConnectionStalled)
        assertThat(it.state.value.status).isEqualTo(CallStatus.RECONNECTING)
    }

    private fun takenOver(id: String) = CallEndedSignal(id, CallEvent.ContinuedElsewhere, answeredElsewhere = true)

    private fun answeredElsewhere(id: String) = CallEndedSignal(id, CallEvent.RemoteHangUp, answeredElsewhere = true)

    private fun verifyNothingOnTheWire() {
        verify(exactly = 0) { signalManager.emitEnd(any(), any()) }
        verify(exactly = 0) { signalManager.emitEndAcked(any(), any(), any()) }
        verify(exactly = 0) { signalManager.emitLeave(any()) }
        verify(exactly = 0) { signalManager.emitAnalytics(any(), any()) }
    }

    private fun assertYieldedSilently(vm: CallViewModel) {
        assertThat(vm.state.value.status).isEqualTo(CallStatus.ENDED)
        assertThat(vm.state.value.endReason).isEqualTo(CallEndReason.ContinuedElsewhere)
        assertThat(vm.state.value.canRetry).isFalse()
        assertThat(telecomReports.filter { it.state == TelecomConnectionState.Disconnected }).containsExactly(
            TelecomConnectionUpdate(TelecomConnectionState.Disconnected, TelecomDisconnectCause.Remote),
        )
        assertThat(cues).doesNotContain(CallCue.Ended)
        verify(exactly = 1) { coordinator.end() }
        verify(exactly = 0) { coordinator.sendHangupBye(any()) }
        verifyNothingOnTheWire()
    }

    @Test
    fun `a connected call taken over by another device of the account yields silently`() = runTest {
        val vm = connected()

        endedCalls.emit(takenOver("in-1"))

        assertYieldedSilently(vm)
    }

    @Test
    fun `a reconnecting call taken over by another device of the account yields silently`() = runTest {
        val vm = reconnecting()

        endedCalls.emit(takenOver("in-1"))

        assertYieldedSilently(vm)
    }

    @Test
    fun `an unmarked already-answered frame never cuts an established call`() = runTest {
        val vm = connected()

        endedCalls.emit(answeredElsewhere("in-1"))

        assertThat(vm.state.value.status).isEqualTo(CallStatus.CONNECTED)
        verify(exactly = 0) { coordinator.end() }
        verifyNothingOnTheWire()
    }

    @Test
    fun `a takeover of another call leaves the established call alone`() = runTest {
        val vm = connected()

        endedCalls.emit(takenOver("call-stranger"))

        assertThat(vm.state.value.status).isEqualTo(CallStatus.CONNECTED)
        verify(exactly = 0) { coordinator.end() }
        verifyNothingOnTheWire()
    }

    @Test
    fun `a takeover of the waiting call only retires its banner`() = runTest {
        val vm = connected()
        incomingOffers.emit(
            WaitingCall(callId = "call-77", callerId = "bob", callerName = "Bob", isVideo = false, conversationId = "conv-2"),
        )
        assertThat(vm.state.value.waitingBanner).isNotNull()

        endedCalls.emit(takenOver("call-77"))

        assertThat(vm.state.value.status).isEqualTo(CallStatus.CONNECTED)
        assertThat(vm.state.value.waitingBanner).isNull()
        verifyNothingOnTheWire()
    }

    @Test
    fun `the call taken over and then ended on the other device stays a call that continued elsewhere`() = runTest {
        val vm = connected()

        endedCalls.emit(takenOver("in-1"))
        endedCalls.emit(CallEndedSignal("in-1", CallEvent.RemoteHangUp))

        assertThat(vm.state.value.endReason).isEqualTo(CallEndReason.ContinuedElsewhere)
        verifyNothingOnTheWire()
    }
}
