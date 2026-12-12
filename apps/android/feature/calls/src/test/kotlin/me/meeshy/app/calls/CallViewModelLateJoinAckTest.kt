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
import me.meeshy.sdk.model.call.CallEndedSignal
import me.meeshy.sdk.model.call.CallEvent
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
 * #23376 — l'appelé décroche puis raccroche (ou refuse) pendant que `call:join` attend son accusé. Le `call:end` dû ne
 * part qu'une fois l'accusé rendu, sauf refus qui prouve l'appel fini ou absent (#23462 : `CALL_ENDED`, `CALL_NOT_FOUND`,
 * `CALL_NOT_ACTIVE`) : jamais en course avec `call:join`. L'accusé tardif n'ouvre rien — ni médias, ni TURN,
 * ni annonce caméra, ni micro coupé. Jumeau de [CallViewModelLateInitiateAckTest] (#22195), web #22196.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CallViewModelLateJoinAckTest {

    private val dispatcher = UnconfinedTestDispatcher()
    private val signalManager: CallSignalManager = mockk(relaxed = true)
    private val coordinator: WebRtcCallCoordinator = mockk(relaxed = true)
    private val sessionRepository: SessionRepository = mockk(relaxed = true)
    private val timer = ManualTurnTimer()
    private val acks = ArrayDeque<CompletableDeferred<CallJoinResult>>()
    private val endedCalls = MutableSharedFlow<CallEndedSignal>(extraBufferCapacity = 16)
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
    private val incoming = CallConfig(
        peerId = "ada", peerName = "Ada", isVideo = true, isOutgoing = false, conversationId = "conv-1", callId = "in-1",
    )

    @Before
    fun setUp() {
        Dispatchers.setMain(dispatcher)
        every { signalManager.events } returns MutableSharedFlow()
        every { signalManager.incomingOffers } returns MutableSharedFlow()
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

    private val joined = CallJoinResult.Success(turn)

    private fun noEndSent() {
        verify(exactly = 0) { signalManager.emitEndAcked(any(), any(), any()) }
        verify(exactly = 0) { signalManager.emitEnd(any(), any()) }
    }

    private fun endSentOnce(reason: String?) {
        verify(exactly = 1) { signalManager.emitEndAcked("in-1", reason, any()) }
        verify(exactly = 1) { signalManager.emitEndAcked(any(), any(), any()) }
        verify(exactly = 0) { signalManager.emitEnd(any(), any()) }
    }

    private fun nothingOpened() {
        verify(exactly = 0) {
            coordinator.startIncoming(any(), any(), any(), any(), any(), any(), any(), any(), any(), any())
        }
        verify(exactly = 0) { signalManager.emitToggleVideo(any(), any()) }
        verify(exactly = 0) { signalManager.emitToggleAudio(any(), any()) }
        assertThat(timer.armed).isEmpty()
    }

    private fun answeredThenLeft(leave: (CallViewModel) -> Unit): CallViewModel = vm().also { vm ->
        vm.start(incoming)
        vm.answerWithMicrophoneMuted(true)
        vm.acceptWithoutVideo()
        leave(vm)
    }

    private val exits = listOf<(CallViewModel) -> Unit>({ it.hangUp() }, { it.decline() })

    @Test
    fun `leaving while the join waits for its ACK sends no end before the ACK`() {
        exits.forEach { leave ->
            answeredThenLeft(leave)
            noEndSent()
            acks.removeFirst()
        }
    }

    @Test
    fun `a join ACK that lands after the hang-up ends the call once and opens nothing`() {
        answeredThenLeft { it.hangUp() }

        acks.removeFirst().complete(joined)

        endSentOnce(reason = null)
        nothingOpened()
    }

    @Test
    fun `before the call connects a refusal stays a refusal - a join ACK after a decline once answered ends the call once as rejected`() {
        answeredThenLeft { it.decline() }

        acks.removeFirst().complete(joined)

        endSentOnce(reason = "rejected")
        nothingOpened()
    }

    @Test
    fun `a join that timed out after the hang-up still ends the call once and opens nothing`() {
        answeredThenLeft { it.hangUp() }

        acks.removeFirst().complete(CallJoinResult.Failure(CallJoinAckParser.NO_ACK))

        endSentOnce(reason = null)
        nothingOpened()
    }

    @Test
    fun `before the call connects a refusal stays a refusal - an offline join after a decline still owes the rejection once`() {
        answeredThenLeft { it.decline() }

        acks.removeFirst().complete(CallJoinResult.Failure("socket not connected"))

        endSentOnce(reason = "rejected")
        nothingOpened()
    }

    @Test
    fun `a refused join after leaving sends no end at all`() {
        exits.forEach { leave ->
            answeredThenLeft(leave)
            acks.removeFirst().complete(CallJoinResult.Failure("Call ended", code = "CALL_ENDED", endReason = "completed"))
        }

        noEndSent()
        nothingOpened()
    }

    @Test
    fun `a join ACK before the hang-up opens the call, and the hang-up ends it once`() {
        val vm = vm()
        vm.start(incoming)
        vm.accept()

        acks.removeFirst().complete(joined)

        verify(exactly = 1) {
            coordinator.startIncoming(
                scope = any(), callId = "in-1", iceServers = turn, peerId = "ada", selfId = any(), isVideo = true,
                onMediaConnected = any(), onMediaStalled = any(), speakerOn = any(), conversationId = "conv-1",
            )
        }
        assertThat(timer.armed).hasSize(1)
        noEndSent()

        vm.hangUp()

        endSentOnce(reason = null)
    }

    private val nextIncoming = incoming.copy(peerId = "grace", peerName = "Grace", isVideo = false, conversationId = "conv-2", callId = "in-2")

    private fun answeredThenEndedRemotely(): CallViewModel = vm().also { vm ->
        vm.start(incoming)
        vm.accept()
        check(endedCalls.tryEmit(CallEndedSignal(callId = "in-1", event = CallEvent.RemoteHangUp)))
    }

    @Test
    fun `a join ACK that lands after the caller ended the call opens nothing and owes no end`() {
        answeredThenEndedRemotely()

        acks.removeFirst().complete(joined)

        noEndSent()
        nothingOpened()
    }

    @Test
    fun `the first call's late join ACK leaves an incoming call that rang since ringing and closed`() {
        val vm = answeredThenEndedRemotely()
        vm.dismiss()
        vm.start(nextIncoming)

        acks.removeFirst().complete(joined)

        noEndSent()
        nothingOpened()
        assertThat(vm.activeCallId).isEqualTo("in-2")
        assertThat(vm.state.value.status).isEqualTo(CallStatus.INCOMING)
    }

    @Test
    fun `the first call's late join ACK after its hang-up ends the first call only`() {
        val vm = answeredThenLeft { it.hangUp() }
        vm.dismiss()
        vm.start(nextIncoming)

        acks.removeFirst().complete(joined)

        endSentOnce(reason = null)
        verify(exactly = 0) { signalManager.emitEndAcked("in-2", any(), any()) }
        nothingOpened()
        assertThat(vm.state.value.status).isEqualTo(CallStatus.INCOMING)
    }

    @Test
    fun `declining a call that rang since does not wait for the previous call's join ACK`() {
        val vm = answeredThenEndedRemotely()
        vm.dismiss()
        vm.start(nextIncoming)

        vm.decline()

        verify(exactly = 1) { signalManager.emitEndAcked("in-2", "rejected", any()) }
        acks.removeFirst().complete(joined)
        verify(exactly = 1) { signalManager.emitEndAcked(any(), any(), any()) }
        verify(exactly = 0) { signalManager.emitEndAcked("in-1", any(), any()) }
        nothingOpened()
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
    fun `a screen torn down while the join waits still sends the end owed by the hang-up, once`() {
        val vm = answeredThenLeft { it.hangUp() }
        noEndSent()

        clearedWith(vm)

        endSentOnce(reason = null)
        nothingOpened()
    }

    @Test
    fun `answering the next call keeps the end owed by the previous call's pending join`() {
        val vm = answeredThenLeft { it.hangUp() }
        vm.dismiss()
        vm.start(nextIncoming)
        vm.accept()

        acks.removeFirst().complete(joined)

        endSentOnce(reason = null)
        verify(exactly = 0) { signalManager.emitEndAcked("in-2", any(), any()) }
    }

    @Test
    fun `before the call connects a refusal stays a refusal - a hang-up after the decline keeps the rejection as the owed reason`() {
        answeredThenLeft { vm ->
            vm.decline()
            vm.hangUp()
        }

        acks.removeFirst().complete(joined)

        endSentOnce(reason = "rejected")
        nothingOpened()
    }

    @Test
    fun `a refusal proving the call over or gone after leaving owes no end`() {
        listOf("CALL_ENDED", "CALL_NOT_FOUND", "CALL_NOT_ACTIVE").forEach { code ->
            answeredThenLeft { it.hangUp() }
            acks.removeFirst().complete(CallJoinResult.Failure("refused", code = code))
        }

        noEndSent()
        nothingOpened()
    }

    @Test
    fun `any other coded failure after leaving may have left the call alive, so that call is ended once`() {
        val codes = listOf(
            "RATE_LIMIT_EXCEEDED", "INTERNAL", "VALIDATION_ERROR", "NOT_A_PARTICIPANT", "Participant not found after joining",
        )
        codes.forEachIndexed { index, code ->
            val vm = vm()
            vm.start(incoming.copy(callId = "in-r$index"))
            vm.accept()
            vm.hangUp()

            acks.removeFirst().complete(CallJoinResult.Failure("refused", code = code))

            verify(exactly = 1) { signalManager.emitEndAcked("in-r$index", null, any()) }
        }
        verify(exactly = codes.size) { signalManager.emitEndAcked(any(), any(), any()) }
        verify(exactly = 0) { signalManager.emitEnd(any(), any()) }
        nothingOpened()
    }
}
