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
 * #24466 — l'appel REPRIS au lancement n'est pas un appel neuf (iOS `CallResumeLedger` + `abandonOnServer`) : tant que
 * sa liaison ne s'est pas rétablie, il s'accorde la fenêtre de reprise, n'attend pas d'offre bornée, n'est condamné ni
 * par `NOT_A_PARTICIPANT` ni par `CALL_STATE_CONFLICT`, et son échec SE TAIT — `call:end` terminerait l'appel pour celui
 * qui attend le revenant. Le raccroché de l'utilisateur, lui, part toujours.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CallViewModelLaunchResumeTest {

    private val dispatcher = UnconfinedTestDispatcher()
    private val signalManager: CallSignalManager = mockk(relaxed = true)
    private val coordinator: WebRtcCallCoordinator = mockk(relaxed = true)
    private val sessionRepository: SessionRepository = mockk(relaxed = true)
    private val acks = ArrayDeque<CompletableDeferred<CallJoinResult>>()
    private val connectWindow = MutableSharedFlow<Unit>(extraBufferCapacity = 4)
    private val offerWindow = MutableSharedFlow<Unit>(extraBufferCapacity = 4)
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
    private val resumed = CallConfig(
        peerId = "ada", peerName = "Ada", isVideo = false, isOutgoing = false, conversationId = "conv-1", callId = "live-1",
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

    private fun vm(ledger: CallResumeLedger) = CallViewModel(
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
        CallEndReconciler(signalManager),
        CallTeardownController(emptySet()),
        resumeLedger = ledger,
    )

    /** La reprise inscrite par [CallLaunchResume], puis l'écran d'appel qui la décroche seul ; l'accusé du `call:join` arrive. */
    private fun answered(resuming: Boolean): CallViewModel {
        val ledger = CallResumeLedger().also { if (resuming) it.begin(resumed.callId) }
        return vm(ledger).also { vm ->
            vm.start(resumed)
            vm.accept()
            acks.removeFirst().complete(CallJoinResult.Success(turn))
        }
    }

    private fun verifyNoEndOnWire() {
        verify(exactly = 0) { signalManager.emitEndAcked(any(), any(), any()) }
        verify(exactly = 0) { signalManager.emitEnd(any(), any()) }
    }

    @Test
    fun `a resume that never reconnects fails locally and stays silent on the wire - the server grace decides`() {
        val vm = answered(resuming = true)

        check(connectWindow.tryEmit(Unit))

        assertThat(vm.state.value.status).isEqualTo(CallStatus.ENDED)
        verifyNoEndOnWire()
    }

    @Test
    fun `an ordinary answered call that never connects still tells the wire, once`() {
        val vm = answered(resuming = false)

        check(connectWindow.tryEmit(Unit))

        assertThat(vm.state.value.status).isEqualTo(CallStatus.ENDED)
        verify(exactly = 1) { signalManager.emitEndAcked("live-1", null, any()) }
    }

    @Test
    fun `a resume waits for no bounded offer - its only bound is the resume window`() {
        val vm = answered(resuming = true)

        offerWindow.tryEmit(Unit)

        assertThat(vm.state.value.isAwaitingPeerOffer).isFalse()
        assertThat(vm.state.value.status).isEqualTo(CallStatus.CONNECTING)
    }

    @Test
    fun `NOT_A_PARTICIPANT and CALL_STATE_CONFLICT do not condemn a resume`() {
        val vm = answered(resuming = true)

        callErrors.tryEmit(CallErrorSignal(code = "NOT_A_PARTICIPANT", callId = "live-1", message = "gone"))
        callErrors.tryEmit(CallErrorSignal(code = "CALL_STATE_CONFLICT", callId = "live-1", message = "race"))

        assertThat(vm.state.value.status).isEqualTo(CallStatus.CONNECTING)
        verifyNoEndOnWire()
    }

    @Test
    fun `CALL_ENDED stays terminal for a resume`() {
        val vm = answered(resuming = true)

        callErrors.tryEmit(CallErrorSignal(code = "CALL_ENDED", callId = "live-1", message = "ended"))

        assertThat(vm.state.value.status).isEqualTo(CallStatus.ENDED)
    }

    @Test
    fun `NOT_A_PARTICIPANT on an ordinary call still ends it`() {
        val vm = answered(resuming = false)

        callErrors.tryEmit(CallErrorSignal(code = "NOT_A_PARTICIPANT", callId = "live-1", message = "gone"))

        assertThat(vm.state.value.status).isEqualTo(CallStatus.ENDED)
    }

    @Test
    fun `the user hanging up a resume still ends it on the wire`() {
        val vm = answered(resuming = true)

        vm.hangUp()

        assertThat(vm.state.value.status).isEqualTo(CallStatus.ENDED)
        verify(exactly = 1) { signalManager.emitEndAcked("live-1", null, any()) }
    }
}
