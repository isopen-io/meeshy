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
import me.meeshy.sdk.model.call.CallJoinAckParser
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
 * #23376 — l'appelé décroche, puis raccroche (ou refuse) pendant que `call:join` attend son accusé. Rien ne part
 * tout de suite : un `call:end` en course avec `call:join` laisserait une participation fantôme dans un groupe. Le
 * `call:end` dû part UNE fois après l'accusé, si la jointure a pu être admise (accusé positif, ou pas d'accusé), et
 * jamais sur un refus de la passerelle. L'accusé tardif n'ouvre rien : ni média, ni micro, ni vidéo, ni TURN.
 * Jumeau de [CallViewModelLateInitiateAckTest] (#22195) ; web #22196 (`requestJoin`).
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CallViewModelLateJoinAckTest {

    private val dispatcher = UnconfinedTestDispatcher()
    private val signalManager: CallSignalManager = mockk(relaxed = true)
    private val coordinator: WebRtcCallCoordinator = mockk(relaxed = true)
    private val sessionRepository: SessionRepository = mockk(relaxed = true)
    private val timer = ManualTurnTimer()
    private val acks = ArrayDeque<CompletableDeferred<CallJoinResult>>()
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

    private fun incoming(callId: String = "in-1", isVideo: Boolean = false) = CallConfig(
        peerId = "ada", peerName = "Ada", isVideo = isVideo, isOutgoing = false, conversationId = "conv-1", callId = callId,
    )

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
        coEvery { signalManager.emitJoinAwaitingAck(any()) } coAnswers {
            CompletableDeferred<CallJoinResult>().also(acks::addLast).await()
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

    private fun joined() = CallJoinResult.Success(turn)

    private fun held(store: ViewModelStore): CallViewModel {
        val vm = vm()
        val factory = object : ViewModelProvider.Factory {
            @Suppress("UNCHECKED_CAST")
            override fun <T : ViewModel> create(modelClass: Class<T>): T = vm as T
        }
        return ViewModelProvider(store, factory)[CallViewModel::class.java]
    }

    private fun mediaOpenedFor(callId: String, times: Int) = verify(exactly = times) {
        coordinator.startIncoming(any(), callId, turn, "ada", any(), any(), any(), any(), any(), "conv-1")
    }

    private fun mediaNeverOpened() = verify(exactly = 0) {
        coordinator.startIncoming(any(), any(), any(), any(), any(), any(), any(), any(), any(), any())
    }

    private fun noEndOnTheWire() {
        verify(exactly = 0) { signalManager.emitEndAcked(any(), any(), any()) }
        verify(exactly = 0) { signalManager.emitEnd(any(), any()) }
    }

    private fun nothingAnnounced() {
        verify(exactly = 0) { signalManager.emitToggleVideo(any(), any()) }
        verify(exactly = 0) { signalManager.emitToggleAudio(any(), any()) }
        verify(exactly = 0) { coordinator.setMuted(any()) }
    }

    @Test
    fun `a hang-up while the join waits sends nothing, and a positive ACK then ends that call once and opens nothing`() {
        val vm = vm()
        vm.start(incoming(isVideo = true))
        vm.answerWithMicrophoneMuted(true)
        vm.acceptWithoutVideo()
        vm.hangUp()

        noEndOnTheWire()

        acks.removeFirst().complete(joined())

        verify(exactly = 1) { signalManager.emitEndAcked("in-1", null, any()) }
        verify(exactly = 1) { signalManager.emitEndAcked(any(), any(), any()) }
        verify(exactly = 0) { signalManager.emitEnd(any(), any()) }
        mediaNeverOpened()
        nothingAnnounced()
        assertThat(timer.armed).isEmpty()
        assertThat(vm.state.value.status).isEqualTo(CallStatus.ENDED)
        assertThat(vm.state.value.endReason).isEqualTo(CallEndReason.Local)
    }

    @Test
    fun `a decline while the join waits keeps its rejected reason for the end it owes after a positive ACK`() {
        val vm = vm()
        vm.start(incoming())
        vm.accept()
        vm.decline()

        noEndOnTheWire()

        acks.removeFirst().complete(joined())

        verify(exactly = 1) { signalManager.emitEndAcked("in-1", "rejected", any()) }
        verify(exactly = 1) { signalManager.emitEndAcked(any(), any(), any()) }
        mediaNeverOpened()
        nothingAnnounced()
        assertThat(timer.armed).isEmpty()
    }

    @Test
    fun `a refusal proving the call is over or gone owes no end and keeps the hang-up's reason`() {
        listOf(
            CallJoinResult.Failure("Call already ended", code = "CALL_ENDED", endReason = "completed"),
            CallJoinResult.Failure("Call not found", code = "CALL_NOT_FOUND"),
            CallJoinResult.Failure("Call is not active", code = "CALL_NOT_ACTIVE"),
        ).forEach { refusal ->
            val vm = vm()
            vm.start(incoming())
            vm.accept()
            vm.hangUp()

            acks.removeFirst().complete(refusal)

            assertThat(vm.state.value.status).isEqualTo(CallStatus.ENDED)
            assertThat(vm.state.value.endReason).isEqualTo(CallEndReason.Local)
        }
        noEndOnTheWire()
        mediaNeverOpened()
        nothingAnnounced()
    }

    @Test
    fun `any other failure after the hang-up may have left the call alive, so that call is ended once`() {
        listOf("RATE_LIMIT_EXCEEDED", "NOT_A_PARTICIPANT", "INTERNAL", "VALIDATION_ERROR").forEach { code ->
            val vm = vm()
            vm.start(incoming("in-$code"))
            vm.accept()
            vm.hangUp()

            acks.removeFirst().complete(CallJoinResult.Failure("refused", code = code))

            verify(exactly = 1) { signalManager.emitEndAcked("in-$code", null, any()) }
            assertThat(vm.state.value.endReason).isEqualTo(CallEndReason.Local)
        }
        verify(exactly = 4) { signalManager.emitEndAcked(any(), any(), any()) }
        mediaNeverOpened()
        nothingAnnounced()
    }

    @Test
    fun `a view model cleared while the join waits still sends the end the gesture owes, once`() {
        val store = ViewModelStore()
        val vm = held(store)
        vm.start(incoming())
        vm.accept()
        vm.decline()
        noEndOnTheWire()

        store.clear()

        verify(exactly = 1) { signalManager.emitEndAcked("in-1", "rejected", any()) }
        verify(exactly = 1) { signalManager.emitEndAcked(any(), any(), any()) }
        mediaNeverOpened()
    }

    @Test
    fun `a view model cleared while the join waits without any hang-up sends no end`() {
        val store = ViewModelStore()
        val vm = held(store)
        vm.start(incoming())
        vm.accept()

        store.clear()

        noEndOnTheWire()
    }

    @Test
    fun `no ACK after the hang-up may still have admitted the join, so that call is ended once`() {
        val vm = vm()
        vm.start(incoming())
        vm.accept()
        vm.hangUp()

        acks.removeFirst().complete(CallJoinResult.Failure(CallJoinAckParser.NO_ACK))

        verify(exactly = 1) { signalManager.emitEndAcked("in-1", null, any()) }
        verify(exactly = 1) { signalManager.emitEndAcked(any(), any(), any()) }
        mediaNeverOpened()
        assertThat(vm.state.value.endReason).isEqualTo(CallEndReason.Local)
    }

    @Test
    fun `an accept without hang-up opens the call on the ACK, and a later hang-up ends it at once`() {
        val vm = vm()
        vm.start(incoming(isVideo = true))
        vm.answerWithMicrophoneMuted(true)
        vm.acceptWithoutVideo()

        acks.removeFirst().complete(joined())

        mediaOpenedFor("in-1", times = 1)
        verify(exactly = 1) { signalManager.emitToggleVideo("in-1", enabled = false) }
        verify(exactly = 1) { coordinator.setMuted(true) }
        noEndOnTheWire()

        vm.hangUp()

        verify(exactly = 1) { signalManager.emitEndAcked("in-1", null, any()) }
        assertThat(vm.state.value.endReason).isEqualTo(CallEndReason.Local)
    }

    @Test
    fun `an accept without hang-up still fails on a refusal`() {
        val vm = vm()
        vm.start(incoming())
        vm.accept()

        acks.removeFirst().complete(CallJoinResult.Failure("Rate limit exceeded", code = "RATE_LIMIT_EXCEEDED"))

        mediaNeverOpened()
        assertThat(vm.state.value.status).isEqualTo(CallStatus.ENDED)
        assertThat(vm.state.value.endReason).isEqualTo(CallEndReason.Failed("Rate limit exceeded"))
        noEndOnTheWire()
    }

    @Test
    fun `the first call's late ACK ends the first call and leaves a call accepted since alone`() {
        val vm = vm()
        vm.start(incoming("in-1"))
        vm.accept()
        vm.hangUp()
        vm.dismiss()
        vm.start(incoming("in-2"))
        vm.accept()

        acks.removeFirst().complete(joined())

        verify(exactly = 1) { signalManager.emitEndAcked("in-1", null, any()) }
        mediaNeverOpened()
        assertThat(vm.activeCallId).isEqualTo("in-2")
        assertThat(vm.state.value.status).isEqualTo(CallStatus.CONNECTING)

        acks.removeFirst().complete(joined())

        mediaOpenedFor("in-2", times = 1)
        verify(exactly = 0) { signalManager.emitEndAcked("in-2", any(), any()) }
        assertThat(vm.state.value.status).isEqualTo(CallStatus.CONNECTING)
    }

    @Test
    fun `a call that rang since the first join is ended at once when declined, whatever the first ACK does`() {
        val vm = vm()
        vm.start(incoming("in-1"))
        vm.accept()
        vm.hangUp()
        vm.dismiss()
        vm.start(incoming("in-2"))
        vm.decline()

        verify(exactly = 1) { signalManager.emitEndAcked("in-2", "rejected", any()) }
        verify(exactly = 0) { signalManager.emitEndAcked("in-1", any(), any()) }

        acks.removeFirst().complete(CallJoinResult.Failure("Call already ended", code = "CALL_ENDED"))

        verify(exactly = 0) { signalManager.emitEndAcked("in-1", any(), any()) }
        mediaNeverOpened()
    }

    @Test
    fun `a remote end while the join waits opens nothing on the late ACK and owes no end`() {
        val vm = vm()
        vm.start(incoming())
        vm.accept()
        vm.onSignal(me.meeshy.sdk.model.call.CallEvent.RemoteHangUp)

        acks.removeFirst().complete(joined())

        mediaNeverOpened()
        nothingAnnounced()
        noEndOnTheWire()
        assertThat(vm.state.value.endReason).isEqualTo(CallEndReason.Remote)
    }
}
