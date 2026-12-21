package me.meeshy.app.calls

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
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
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.model.call.CallCue
import me.meeshy.sdk.model.call.CallEndReason
import me.meeshy.sdk.model.call.CallEndedSignal
import me.meeshy.sdk.model.call.CallInitiateAck
import me.meeshy.sdk.model.call.CallInitiateResult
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
 * #22195 — l'appelant raccroche pendant que `call:initiate` attend son accusé. L'accusé qui arrive ensuite appartient
 * à un appel fini : il ferme la session serveur (un seul `call:end`, par le même chemin que [CallViewModel.hangUp]) et
 * n'ouvre rien — ni médias, ni ICE, ni TURN. iOS `CallOutgoingDial` (« ACK arrived after end »), web #22202.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CallViewModelLateInitiateAckTest {

    private val dispatcher = UnconfinedTestDispatcher()
    private val signalManager: CallSignalManager = mockk(relaxed = true)
    private val coordinator: WebRtcCallCoordinator = mockk(relaxed = true)
    private val sessionRepository: SessionRepository = mockk(relaxed = true)
    private val timer = ManualTurnTimer()
    private val acks = ArrayDeque<CompletableDeferred<CallInitiateResult>>()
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
    private val turn = listOf(SocketIceServer(urls = listOf("turn:relay"), username = "u", credential = "p"))
    private val outgoing =
        CallConfig(peerId = "ada", peerName = "Ada", isVideo = false, isOutgoing = true, conversationId = "conv-1")

    @Before
    fun setUp() {
        Dispatchers.setMain(dispatcher)
        every { signalManager.events } returns MutableSharedFlow()
        every { signalManager.incomingOffers } returns MutableSharedFlow()
        every { signalManager.endedCalls } returns MutableSharedFlow<CallEndedSignal>()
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
        coEvery { signalManager.emitInitiate(any(), any()) } coAnswers {
            CompletableDeferred<CallInitiateResult>().also(acks::addLast).await()
        }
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
    )

    private fun ack(callId: String) =
        CallInitiateResult.Success(CallInitiateAck(callId = callId, iceServers = turn, ttlSeconds = 3_600))

    private fun mediaOpenedFor(callId: String, times: Int) = verify(exactly = times) {
        coordinator.startOutgoing(
            scope = any(), callId = callId, iceServers = turn, peerId = "ada", selfId = any(), isVideo = false,
            onMediaConnected = any(), onMediaStalled = any(), speakerOn = any(), conversationId = "conv-1",
        )
    }

    private fun mediaNeverOpened() = verify(exactly = 0) {
        coordinator.startOutgoing(any(), any(), any(), any(), any(), any(), any(), any(), any(), any())
    }

    private fun endsSentFor(callId: String) = verify(exactly = 1) { signalManager.emitEndAcked(callId, null, any()) }

    @Test
    fun `an ACK that lands after the hang-up ends that call on the wire once and opens nothing`() {
        val vm = vm()
        vm.start(outgoing)
        vm.hangUp()
        verify(exactly = 0) { signalManager.emitEndAcked(any(), any(), any()) }

        acks.removeFirst().complete(ack("call-1"))

        endsSentFor("call-1")
        verify(exactly = 0) { signalManager.emitEnd(any(), any()) }
        mediaNeverOpened()
        assertThat(timer.armed).isEmpty()
        assertThat(vm.state.value.status).isEqualTo(CallStatus.ENDED)
        assertThat(vm.state.value.endReason).isEqualTo(CallEndReason.Local)
    }

    @Test
    fun `an ACK before the hang-up opens the call, and the hang-up ends it once`() {
        val vm = vm()
        vm.start(outgoing)
        acks.removeFirst().complete(ack("call-1"))

        mediaOpenedFor("call-1", times = 1)
        assertThat(timer.armed).hasSize(1)
        assertThat(vm.state.value.status).isEqualTo(CallStatus.OUTGOING_RINGING)

        vm.hangUp()

        endsSentFor("call-1")
        assertThat(vm.state.value.endReason).isEqualTo(CallEndReason.Local)
    }

    @Test
    fun `a timeout or a refusal after the hang-up invents no end and keeps the hang-up's reason`() {
        listOf(CallInitiateResult.Timeout, CallInitiateResult.ServerError("BUSY"), CallInitiateResult.Malformed).forEach { late ->
            val vm = vm()
            vm.start(outgoing)
            vm.hangUp()

            acks.removeFirst().complete(late)

            assertThat(vm.state.value.status).isEqualTo(CallStatus.ENDED)
            assertThat(vm.state.value.endReason).isEqualTo(CallEndReason.Local)
        }
        verify(exactly = 0) { signalManager.emitEndAcked(any(), any(), any()) }
        verify(exactly = 0) { signalManager.emitEnd(any(), any()) }
    }

    @Test
    fun `the first call's late ACK ends the first call and leaves the redial alone`() {
        val vm = vm()
        vm.start(outgoing)
        vm.hangUp()
        vm.dismiss()
        vm.start(outgoing)

        acks.removeFirst().complete(ack("call-1"))

        endsSentFor("call-1")
        mediaNeverOpened()
        assertThat(vm.activeCallId).isEmpty()
        assertThat(vm.state.value.status).isEqualTo(CallStatus.OUTGOING_RINGING)

        acks.removeFirst().complete(ack("call-2"))

        mediaOpenedFor("call-2", times = 1)
        assertThat(vm.activeCallId).isEqualTo("call-2")
        verify(exactly = 0) { signalManager.emitEndAcked("call-2", any(), any()) }
    }

    @Test
    fun `the first call's late failure does not fail the redial`() {
        val vm = vm()
        vm.start(outgoing)
        vm.hangUp()
        vm.dismiss()
        vm.start(outgoing)

        acks.removeFirst().complete(CallInitiateResult.Timeout)

        assertThat(vm.state.value.status).isEqualTo(CallStatus.OUTGOING_RINGING)
        assertThat(vm.state.value.endReason).isNull()
    }

    @Test
    fun `a start replayed while the dial waits for its ACK leaves that ACK the live call's`() {
        val vm = vm()
        vm.start(outgoing)
        vm.start(outgoing)
        vm.start(outgoing.copy(peerId = "grace", conversationId = "conv-2"))

        acks.removeFirst().complete(ack("call-1"))

        mediaOpenedFor("call-1", times = 1)
        assertThat(vm.activeCallId).isEqualTo("call-1")
        assertThat(vm.state.value.status).isEqualTo(CallStatus.OUTGOING_RINGING)
        verify(exactly = 0) { signalManager.emitEndAcked(any(), any(), any()) }
        assertThat(acks).isEmpty()
    }

    @Test
    fun `the first call's late ACK ends the first call and leaves an incoming call that rang since alone`() {
        val vm = vm()
        vm.start(outgoing)
        vm.hangUp()
        vm.dismiss()
        vm.start(CallConfig(peerId = "grace", peerName = "Grace", isVideo = false, isOutgoing = false, conversationId = "conv-2", callId = "in-1"))

        acks.removeFirst().complete(ack("call-1"))

        endsSentFor("call-1")
        mediaNeverOpened()
        assertThat(vm.activeCallId).isEqualTo("in-1")
        assertThat(vm.state.value.status).isEqualTo(CallStatus.INCOMING)
        verify(exactly = 0) { signalManager.emitEndAcked("in-1", any(), any()) }
    }

    private fun clearedWith(vm: CallViewModel) {
        val store = ViewModelStore()
        ViewModelProvider(store, object : ViewModelProvider.Factory {
            @Suppress("UNCHECKED_CAST")
            override fun <T : ViewModel> create(modelClass: Class<T>): T = vm as T
        })[CallViewModel::class.java]
        store.clear()
    }

    @Test
    fun `a screen torn down while the dial waits still ends the call its late ACK opens, once`() {
        val vm = vm()
        vm.start(outgoing)

        clearedWith(vm)
        verify(exactly = 0) { signalManager.emitEndAcked(any(), any(), any()) }
        acks.removeFirst().complete(ack("call-1"))

        endsSentFor("call-1")
        verify(exactly = 1) { signalManager.emitEndAcked(any(), any(), any()) }
        verify(exactly = 0) { signalManager.emitEnd(any(), any()) }
        mediaNeverOpened()
    }

    @Test
    fun `a timeout, a refusal or a malformed ACK after the screen is torn down invents no end`() {
        listOf(CallInitiateResult.Timeout, CallInitiateResult.ServerError("BUSY"), CallInitiateResult.Malformed).forEach { late ->
            val vm = vm()
            vm.start(outgoing)
            clearedWith(vm)

            acks.removeFirst().complete(late)
        }
        verify(exactly = 0) { signalManager.emitEndAcked(any(), any(), any()) }
        verify(exactly = 0) { signalManager.emitEnd(any(), any()) }
        mediaNeverOpened()
    }

    @Test
    fun `a screen torn down after the ACK leaves the identified call as today`() {
        val vm = vm()
        vm.start(outgoing)
        acks.removeFirst().complete(ack("call-1"))

        clearedWith(vm)

        verify(exactly = 0) { signalManager.emitEndAcked(any(), any(), any()) }
        verify(exactly = 0) { signalManager.emitEnd(any(), any()) }
    }

    @Test
    fun `a hang-up then a teardown before the ACK end that call once in all`() {
        val vm = vm()
        vm.start(outgoing)
        vm.hangUp()
        clearedWith(vm)

        acks.removeFirst().complete(ack("call-1"))

        endsSentFor("call-1")
        verify(exactly = 1) { signalManager.emitEndAcked(any(), any(), any()) }
        verify(exactly = 0) { signalManager.emitEnd(any(), any()) }
        mediaNeverOpened()
    }

    @Test
    fun `a teardown while a redial and the first dial both wait ends each call its ACK opens, once`() {
        val vm = vm()
        vm.start(outgoing)
        vm.hangUp()
        vm.dismiss()
        vm.start(outgoing)
        clearedWith(vm)

        acks.removeFirst().complete(ack("call-1"))
        acks.removeFirst().complete(ack("call-2"))

        endsSentFor("call-1")
        endsSentFor("call-2")
        verify(exactly = 2) { signalManager.emitEndAcked(any(), any(), any()) }
        mediaNeverOpened()
    }
}
