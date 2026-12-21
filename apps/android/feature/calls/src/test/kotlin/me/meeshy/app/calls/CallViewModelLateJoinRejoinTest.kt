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
 * #23376, seconde moitié — ce que la jointure en attente DOIT quand l'appel a bougé entre-temps : le même appel
 * rejoint (re-sonné, re-décroché) ou un autre appel qui sonne. L'accusé tardif d'une jointure abandonnée n'ouvre jamais
 * rien sur l'appel suivant, et ne ferme jamais une jointure plus récente du même appel, ni à l'accusé ni quand l'écran
 * meurt (#23462). Témoins de QA portés de la PR #23433 contre les mutations qui survivaient à [CallViewModelLateJoinAckTest].
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CallViewModelLateJoinRejoinTest {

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

    @Test
    fun `the late ACK of a call ended remotely opens nothing on the call that rings since`() {
        val vm = vm()
        vm.start(incoming("in-1"))
        vm.accept()
        vm.onSignal(me.meeshy.sdk.model.call.CallEvent.RemoteHangUp)
        vm.dismiss()
        vm.start(incoming("in-2"))

        acks.removeFirst().complete(joined())

        mediaNeverOpened()
        verify(exactly = 0) { signalManager.emitToggleVideo(any(), any()) }
        verify(exactly = 0) { signalManager.emitToggleAudio(any(), any()) }
        noEndOnTheWire()
        assertThat(timer.armed).isEmpty()
        assertThat(vm.state.value.status).isEqualTo(CallStatus.INCOMING)

        vm.accept()
        acks.removeFirst().complete(joined())

        mediaOpenedFor("in-2", times = 1)
        noEndOnTheWire()
    }

    @Test
    fun `the same call joined again and hung up again owes nothing on the first ACK and one end on its own`() {
        val vm = vm()
        vm.start(incoming("in-1"))
        vm.accept()
        vm.hangUp()
        vm.dismiss()
        vm.start(incoming("in-1"))
        vm.accept()
        vm.hangUp()

        acks.removeFirst().complete(joined())

        noEndOnTheWire()

        acks.removeFirst().complete(joined())

        verify(exactly = 1) { signalManager.emitEndAcked("in-1", null, any()) }
        verify(exactly = 1) { signalManager.emitEndAcked(any(), any(), any()) }
        verify(exactly = 0) { signalManager.emitEnd(any(), any()) }
        mediaNeverOpened()
    }

    @Test
    fun `the first ACK landing after a newer join of the same call opened it never ends that call`() {
        val vm = vm()
        vm.start(incoming("in-1"))
        vm.accept()
        vm.hangUp()
        vm.dismiss()
        vm.start(incoming("in-1"))
        vm.accept()

        acks.removeLast().complete(joined())

        mediaOpenedFor("in-1", times = 1)

        acks.removeFirst().complete(joined())

        noEndOnTheWire()
        mediaOpenedFor("in-1", times = 1)
        assertThat(vm.state.value.status).isEqualTo(CallStatus.CONNECTING)

        vm.hangUp()

        verify(exactly = 1) { signalManager.emitEndAcked("in-1", null, any()) }
    }

    @Test
    fun `the same call rung again and declined is ended once, as rejected, whatever the first ACK owes`() {
        val vm = vm()
        vm.start(incoming("in-1"))
        vm.accept()
        vm.hangUp()
        vm.dismiss()
        vm.start(incoming("in-1"))
        vm.decline()

        acks.removeFirst().complete(joined())

        verify(exactly = 1) { signalManager.emitEndAcked("in-1", "rejected", any()) }
        verify(exactly = 1) { signalManager.emitEndAcked(any(), any(), any()) }
        verify(exactly = 0) { signalManager.emitEnd(any(), any()) }
        mediaNeverOpened()
    }

    @Test
    fun `an older abandoned join still waiting never swallows the end owed by the newer join of the same call`() {
        val vm = vm()
        vm.start(incoming("in-1"))
        vm.accept()
        vm.onSignal(me.meeshy.sdk.model.call.CallEvent.RemoteHangUp)
        vm.dismiss()
        vm.start(incoming("in-1"))
        vm.accept()
        vm.hangUp()

        acks.removeLast().complete(joined())

        verify(exactly = 1) { signalManager.emitEndAcked("in-1", null, any()) }

        acks.removeFirst().complete(joined())

        verify(exactly = 1) { signalManager.emitEndAcked(any(), any(), any()) }
        verify(exactly = 0) { signalManager.emitEnd(any(), any()) }
        mediaNeverOpened()
    }

    @Test
    fun `a screen torn down while the same call is joined again owes nothing for the abandoned join`() {
        val vm = vm()
        vm.start(incoming("in-1"))
        vm.accept()
        vm.hangUp()
        vm.dismiss()
        vm.start(incoming("in-1"))
        vm.accept()

        val store = ViewModelStore()
        ViewModelProvider(store, object : ViewModelProvider.Factory {
            @Suppress("UNCHECKED_CAST")
            override fun <T : ViewModel> create(modelClass: Class<T>): T = vm as T
        })[CallViewModel::class.java]
        store.clear()

        noEndOnTheWire()
        mediaNeverOpened()
    }
}
