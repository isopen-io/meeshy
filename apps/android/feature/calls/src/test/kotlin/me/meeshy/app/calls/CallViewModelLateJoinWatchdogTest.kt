package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import io.mockk.verifyOrder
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
import me.meeshy.sdk.model.call.CallEvent
import me.meeshy.sdk.model.call.CallInitiateAck
import me.meeshy.sdk.model.call.CallInitiateResult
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
 * #23413 — les fins que l'appel se donne à lui-même pendant l'attente de l'accusé de `call:join` (chien de garde de
 * connexion, `call:error` qui rend l'appel impossible) passent par la même dette que [CallViewModel.hangUp] : aucun
 * `call:end` avant l'accusé, un seul après, sauf refus qui prouve l'appel fini. Refuser après avoir décroché termine
 * l'écran, et un second décroché n'ouvre pas un second `call:join`. Jumeau de [CallViewModelLateJoinAckTest].
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CallViewModelLateJoinWatchdogTest {

    private val dispatcher = UnconfinedTestDispatcher()
    private val signalManager: CallSignalManager = mockk(relaxed = true)
    private val coordinator: WebRtcCallCoordinator = mockk(relaxed = true)
    private val sessionRepository: SessionRepository = mockk(relaxed = true)
    private val acks = ArrayDeque<CompletableDeferred<CallJoinResult>>()
    private val connectWindow = MutableSharedFlow<Unit>(extraBufferCapacity = 4)
    private val callErrors = MutableSharedFlow<CallErrorSignal>(extraBufferCapacity = 4)
    private val offers = MutableSharedFlow<WaitingCall>(extraBufferCapacity = 4)
    private val appStatePresence: AppStatePresenceReporter = mockk {
        every { foreground } returns MutableStateFlow<Boolean?>(null)
    }
    private val silentTimer = object : CallWaitingTimer, CallQualityResetTimer, CallReconnectBudget {
        override fun countdown(): Flow<Unit> = emptyFlow()
    }
    private val connectingWatchdog = object : CallConnectingWatchdog {
        override fun countdown(): Flow<Unit> = connectWindow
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

    private fun noEndSent() {
        verify(exactly = 0) { signalManager.emitEndAcked(any(), any(), any()) }
        verify(exactly = 0) { signalManager.emitEnd(any(), any()) }
    }

    private fun endSentOnce(reason: String?) {
        verify(exactly = 1) { signalManager.emitEndAcked("in-1", reason, any()) }
        verify(exactly = 1) { signalManager.emitEndAcked(any(), any(), any()) }
        verify(exactly = 0) { signalManager.emitEnd(any(), any()) }
    }

    private fun nothingOpened() = verify(exactly = 0) {
        coordinator.startIncoming(any(), any(), any(), any(), any(), any(), any(), any(), any(), any())
    }

    private fun answered(): CallViewModel = vm().also { vm ->
        vm.start(incoming)
        vm.accept()
    }

    private fun connectWindowExpires() = check(connectWindow.tryEmit(Unit))

    private fun fatalCallError() = check(callErrors.tryEmit(CallErrorSignal(code = "INTERNAL", callId = "in-1", message = "boom")))

    @Test
    fun `a connect watchdog firing while the join waits sends no end before the ACK and one after`() {
        val vm = answered()

        connectWindowExpires()

        assertThat(vm.state.value.status).isEqualTo(CallStatus.ENDED)
        noEndSent()

        acks.removeFirst().complete(joined)

        endSentOnce(reason = null)
        nothingOpened()
    }

    @Test
    fun `a connect watchdog firing while the join waits owes nothing once the join proves the call over`() {
        answered()
        connectWindowExpires()

        acks.removeFirst().complete(CallJoinResult.Failure("Call ended", code = "CALL_ENDED"))

        noEndSent()
        nothingOpened()
    }

    @Test
    fun `a call error that ends the call while the join waits sends no end before the ACK and one after`() {
        val vm = answered()

        fatalCallError()

        assertThat(vm.state.value.status).isEqualTo(CallStatus.ENDED)
        noEndSent()

        acks.removeFirst().complete(joined)

        endSentOnce(reason = null)
        nothingOpened()
    }

    @Test
    fun `a connect watchdog firing once the call is joined ends it on the wire at once`() {
        answered()
        acks.removeFirst().complete(joined)

        connectWindowExpires()

        endSentOnce(reason = null)
    }

    @Test
    fun `before the call connects a refusal stays a refusal - declining after answering owes the rejection once after the ACK`() {
        val vm = answered()

        vm.decline()

        assertThat(vm.state.value.status).isEqualTo(CallStatus.ENDED)
        noEndSent()

        acks.removeFirst().complete(joined)

        endSentOnce(reason = "rejected")
        nothingOpened()
    }

    @Test
    fun `before the call connects a refusal stays a refusal - a decline once joined but still connecting ends it at once as rejected`() {
        val vm = answered()
        acks.removeFirst().complete(joined)
        assertThat(vm.state.value.status).isEqualTo(CallStatus.CONNECTING)

        vm.decline()

        assertThat(vm.state.value.status).isEqualTo(CallStatus.ENDED)
        endSentOnce(reason = "rejected")
    }

    @Test
    fun `a late decline on a connected call ends it at once as a plain end, never a rejection`() {
        val vm = answered()
        acks.removeFirst().complete(joined)
        vm.onSignal(CallEvent.MediaConnected)
        assertThat(vm.state.value.status).isEqualTo(CallStatus.CONNECTED)

        vm.decline()

        assertThat(vm.state.value.status).isEqualTo(CallStatus.ENDED)
        endSentOnce(reason = null)
    }

    @Test
    fun `a late decline on a reconnecting call ends it at once as a plain end, never a rejection`() {
        val vm = answered()
        acks.removeFirst().complete(joined)
        vm.onSignal(CallEvent.MediaConnected)
        vm.onSignal(CallEvent.ConnectionStalled)
        assertThat(vm.state.value.status).isEqualTo(CallStatus.RECONNECTING)

        vm.decline()

        assertThat(vm.state.value.status).isEqualTo(CallStatus.ENDED)
        endSentOnce(reason = null)
    }

    private fun connected(): CallViewModel = answered().also { vm ->
        acks.removeFirst().complete(joined)
        vm.onSignal(CallEvent.MediaConnected)
    }

    @Test
    fun `#23540 a late decline on a connected call says goodbye in band, like iOS endCall`() {
        connected().decline()

        verify(exactly = 1) { coordinator.sendHangupBye(any()) }
    }

    @Test
    fun `#23540 a late decline on a reconnecting call says goodbye in band`() {
        val vm = connected()
        vm.onSignal(CallEvent.ConnectionStalled)

        vm.decline()

        verify(exactly = 1) { coordinator.sendHangupBye(any()) }
    }

    @Test
    fun `#23540 declining a ringing incoming call sends no in-band goodbye - there is no data channel yet`() {
        vm().apply { start(incoming) }.decline()

        verify(exactly = 0) { coordinator.sendHangupBye(any()) }
    }

    @Test
    fun `#23540 neither a decline nor a hang-up says goodbye in band in a group mesh call, like iOS`() {
        every { coordinator.isGroupCall } returns true
        connected().decline()
        connected().hangUp()

        verify(exactly = 0) { coordinator.sendHangupBye(any()) }
    }

    @Test
    fun `#23611 a two-person call in a group conversation says no goodbye in band, on a hang-up or a decline, like iOS`() {
        every { coordinator.isGroupCall } returns false
        every { coordinator.isKnownGroupConversation } returns true
        connected().hangUp()
        connected().decline()

        verify(exactly = 0) { coordinator.sendHangupBye(any()) }
    }

    @Test
    fun `#23632 an incoming call rung as a group hands its group conversation to the mesh at answer, without a probe`() {
        vm().apply {
            start(incoming.copy(isGroupConversation = true))
            accept()
        }
        acks.removeFirst().complete(joined)

        verify(exactly = 1) {
            coordinator.startIncoming(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), isGroupConversation = true)
        }
    }

    @Test
    fun `#23632 an outgoing call placed from a group hands its group conversation to the mesh at the ACK`() {
        coEvery { signalManager.emitInitiate(any(), any()) } returns CallInitiateResult.Success(CallInitiateAck(callId = "out-1"))
        vm().start(incoming.copy(isOutgoing = true, callId = "", isGroupConversation = true))

        verify(exactly = 1) {
            coordinator.startOutgoing(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), isGroupConversation = true)
        }
    }

    @Test
    fun `#23632 a call that declares nothing hands no group to the mesh - the probe decides, as before`() {
        answered()
        acks.removeFirst().complete(joined)

        verify(exactly = 0) {
            coordinator.startIncoming(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), isGroupConversation = true)
        }
        verify(exactly = 1) {
            coordinator.startIncoming(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), isGroupConversation = false)
        }
    }

    @Test
    fun `#23632 a waiting call rung as a group keeps its group conversation once swapped in`() {
        val vm = connected()
        check(offers.tryEmit(WaitingCall(callId = "in-2", callerId = "bob", callerName = "Bob", isVideo = false, isGroupConversation = true)))

        vm.acceptWaitingSwap()

        assertThat(vm.activeConfig.isGroupConversation).isTrue()
    }

    @Test
    fun `#23611 a two-person call in a direct conversation still says goodbye in band, on a hang-up and on a decline`() {
        every { coordinator.isGroupCall } returns false
        every { coordinator.isKnownGroupConversation } returns false
        connected().hangUp()
        connected().decline()

        verify(exactly = 2) { coordinator.sendHangupBye(any()) }
    }

    @Test
    fun `#23540 hanging up a connected duo call still says goodbye in band once`() {
        connected().hangUp()

        verify(exactly = 1) { coordinator.sendHangupBye(any()) }
    }

    @Test
    fun `#23540 a decline after a hang-up says no second goodbye - the call is already over`() {
        connected().apply { hangUp() }.decline()

        verify(exactly = 1) { coordinator.sendHangupBye(any()) }
    }

    @Test
    fun `#23540 the in-band goodbye leaves before the teardown closes the channel, on a decline and on a hang-up`() {
        connected().decline()
        connected().hangUp()

        verifyOrder {
            coordinator.sendHangupBye(any())
            coordinator.end()
            coordinator.sendHangupBye(any())
            coordinator.end()
        }
    }

    @Test
    fun `an outgoing ring that expires while the socket is down ends the call once the socket returns`() {
        coEvery { signalManager.emitInitiate(any(), any()) } returns CallInitiateResult.Success(CallInitiateAck(callId = "out-1"))
        val reconciler = CallEndReconciler(signalManager)
        val vm = vm(endReconciler = reconciler, ringGuard = CallRingGuardController())
        vm.start(CallConfig(peerId = "ada", peerName = "Ada", isVideo = false, isOutgoing = true, conversationId = "conv-1"))
        assertThat(vm.state.value.status).isEqualTo(CallStatus.OUTGOING_RINGING)
        every { signalManager.isSocketConnected } returns false

        dispatcher.scheduler.advanceTimeBy(45_000)
        dispatcher.scheduler.runCurrent()

        assertThat(vm.state.value.status).isEqualTo(CallStatus.ENDED)
        assertThat(reconciler.pending.map { it.callId }).containsExactly("out-1")

        every { signalManager.isSocketConnected } returns true
        every { signalManager.emitEndAcked(any(), any(), any()) } answers { thirdArg<(Boolean) -> Unit>().invoke(true) }
        reconciler.onSocketAuthenticated()

        verify(exactly = 1) { signalManager.emitEndAcked("out-1", null, any()) }
        assertThat(reconciler.pending).isEmpty()
    }

    /** Raccroché sans réseau, puis « Rejoindre » avant que la socket revienne. */
    private fun joinedAgainWithAnEndStillOwed(reconciler: CallEndReconciler): CallViewModel {
        val vm = vm(endReconciler = reconciler)
        vm.start(incoming)
        vm.accept()
        acks.removeFirst().complete(joined)
        every { signalManager.isSocketConnected } returns false
        vm.hangUp()
        assertThat(reconciler.pending.map { it.callId }).containsExactly("in-1")
        vm.dismiss()
        vm.start(incoming)
        vm.accept()
        every { signalManager.isSocketConnected } returns true
        reconciler.onSocketAuthenticated()
        return vm
    }

    @Test
    fun `a call hung up without network then joined again is not ended once the socket returns, its next hang-up is`() {
        val vm = joinedAgainWithAnEndStillOwed(CallEndReconciler(signalManager))

        acks.removeFirst().complete(joined)

        verify(exactly = 0) { signalManager.emitEndAcked(any(), any(), any()) }
        assertThat(vm.state.value.status).isEqualTo(CallStatus.CONNECTING)

        vm.hangUp()

        verify(exactly = 1) { signalManager.emitEndAcked("in-1", null, any()) }
    }

    @Test
    fun `a call hung up without network whose new join fails is still ended on the wire, once`() {
        joinedAgainWithAnEndStillOwed(CallEndReconciler(signalManager))

        acks.removeFirst().complete(CallJoinResult.Failure("offline"))

        verify(exactly = 1) { signalManager.emitEndAcked("in-1", null, any()) }
        verify(exactly = 1) { signalManager.emitEndAcked(any(), any(), any()) }
    }

    @Test
    fun `declining my own outgoing call while it rings ends it as a plain end, never a rejection`() {
        coEvery { signalManager.emitInitiate(any(), any()) } returns CallInitiateResult.Success(CallInitiateAck(callId = "out-1"))
        val vm = vm()
        vm.start(incoming.copy(isOutgoing = true, callId = ""))
        assertThat(vm.state.value.status).isEqualTo(CallStatus.OUTGOING_RINGING)

        vm.decline()

        assertThat(vm.state.value.status).isEqualTo(CallStatus.ENDED)
        verify(exactly = 1) { signalManager.emitEndAcked("out-1", null, any()) }
        verify(exactly = 1) { signalManager.emitEndAcked(any(), any(), any()) }
        verify(exactly = 0) { signalManager.emitEnd(any(), any()) }
    }

    @Test
    fun `declining a ringing incoming call sends the rejection once, and a second decline sends nothing more`() {
        val vm = vm()
        vm.start(incoming)

        vm.decline()
        vm.decline()

        assertThat(vm.state.value.status).isEqualTo(CallStatus.ENDED)
        endSentOnce(reason = "rejected")
    }

    @Test
    fun `a second accept opens no second join`() {
        val vm = answered()

        vm.accept()

        coVerify(exactly = 1) { signalManager.emitJoinAwaitingAck(any()) }
        acks.removeFirst().complete(joined)
        assertThat(acks).isEmpty()
        verify(exactly = 1) {
            coordinator.startIncoming(any(), "in-1", turn, "ada", any(), any(), any(), any(), any(), "conv-1")
        }
        assertThat(vm.state.value.status).isEqualTo(CallStatus.CONNECTING)
    }

    @Test
    fun `answering without video then accepting again opens one join with the camera kept off`() {
        val vm = vm()
        vm.start(incoming)

        vm.acceptWithoutVideo()
        vm.accept()

        coVerify(exactly = 1) { signalManager.emitJoinAwaitingAck(any()) }
        acks.removeFirst().complete(joined)
        verify(exactly = 1) {
            coordinator.startIncoming(any(), "in-1", turn, "ada", any(), false, any(), any(), any(), "conv-1")
        }
    }

    @Test
    fun `accepting a call already connected opens no second join`() {
        val vm = answered()
        acks.removeFirst().complete(joined)
        vm.onSignal(CallEvent.MediaConnected)
        assertThat(vm.state.value.status).isEqualTo(CallStatus.CONNECTED)

        vm.accept()

        coVerify(exactly = 1) { signalManager.emitJoinAwaitingAck(any()) }
        assertThat(acks).isEmpty()
        assertThat(vm.state.value.status).isEqualTo(CallStatus.CONNECTED)
    }

    @Test
    fun `accepting my own outgoing call while it rings joins nothing`() {
        coEvery { signalManager.emitInitiate(any(), any()) } coAnswers { CompletableDeferred<CallInitiateResult>().await() }
        val vm = vm()
        vm.start(incoming.copy(isOutgoing = true, callId = "out-1"))
        assertThat(vm.state.value.status).isEqualTo(CallStatus.OUTGOING_RINGING)

        vm.accept()

        coVerify(exactly = 0) { signalManager.emitJoinAwaitingAck(any()) }
        assertThat(vm.state.value.status).isEqualTo(CallStatus.OUTGOING_RINGING)
    }
}
