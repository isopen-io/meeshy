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
 * #22519 — l'appelé raccroche pendant que `call:join` attend son accusé (décroché). Le `call:end` ne part pas en course
 * avec la jointure : il part UNE fois, après l'accusé, si la jointure a pu être admise (accusé positif ou absence
 * d'accusé), jamais sur un refus, jamais si le même appel vit de nouveau ici. Aucun média ne s'ouvre après le
 * raccroché. Web #22196, Android `call:initiate` #22195.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CallViewModelLateJoinAckTest {

    private val dispatcher = UnconfinedTestDispatcher()
    private val signalManager: CallSignalManager = mockk(relaxed = true)
    private val coordinator: WebRtcCallCoordinator = mockk(relaxed = true)
    private val sessionRepository: SessionRepository = mockk(relaxed = true)
    private val timer = ManualTurnTimer()
    private val joins = ArrayDeque<CompletableDeferred<CallJoinResult>>()
    private val endedCalls = MutableSharedFlow<CallEndedSignal>(extraBufferCapacity = 4)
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
            CompletableDeferred<CallJoinResult>().also(joins::addLast).await()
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

    private fun answered(vm: CallViewModel = vm()): CallViewModel = vm.apply {
        start(incoming)
        accept()
    }

    private fun mediaOpened(times: Int) = verify(exactly = times) {
        coordinator.startIncoming(any(), any(), any(), any(), any(), any(), any(), any(), any(), any())
    }

    private fun endsSent(times: Int, reason: String? = null) =
        verify(exactly = times) { signalManager.emitEndAcked("in-1", reason, any()) }

    private fun noEndAtAll() {
        verify(exactly = 0) { signalManager.emitEndAcked(any(), any(), any()) }
        verify(exactly = 0) { signalManager.emitEnd(any(), any()) }
    }

    @Test
    fun `a hang-up while the join awaits its ACK sends nothing until the ACK, then ends the joined call once`() {
        val vm = answered()
        vm.hangUp()
        noEndAtAll()

        joins.removeFirst().complete(joined)

        endsSent(times = 1)
        verify(exactly = 0) { signalManager.emitEnd(any(), any()) }
        mediaOpened(times = 0)
        verify(exactly = 0) { signalManager.emitToggleVideo(any(), any()) }
        verify(exactly = 0) { signalManager.emitToggleAudio(any(), any()) }
        assertThat(timer.armed).isEmpty()
        assertThat(vm.state.value.status).isEqualTo(CallStatus.ENDED)
        assertThat(vm.state.value.endReason).isEqualTo(CallEndReason.Local)
    }

    @Test
    fun `a second hang-up while the join still waits does not race the join either`() {
        val vm = answered()
        vm.hangUp()
        vm.hangUp()
        noEndAtAll()

        joins.removeFirst().complete(joined)

        endsSent(times = 1)
    }

    @Test
    fun `a lost ACK after the hang-up still ends the call, since the join may have been admitted`() {
        val vm = answered()
        vm.hangUp()

        joins.removeFirst().complete(CallJoinResult.Failure(CallJoinAckParser.NO_ACK))

        endsSent(times = 1)
        mediaOpened(times = 0)
        assertThat(vm.state.value.endReason).isEqualTo(CallEndReason.Local)
    }

    @Test
    fun `an explicit refusal or an offline socket after the hang-up invents no end`() {
        listOf(
            CallJoinResult.Failure("Call ended", code = "CALL_ENDED", endReason = "completed"),
            CallJoinResult.Failure("socket not connected"),
        ).forEach { late ->
            val vm = answered()
            vm.hangUp()

            joins.removeFirst().complete(late)

            assertThat(vm.state.value.status).isEqualTo(CallStatus.ENDED)
            assertThat(vm.state.value.endReason).isEqualTo(CallEndReason.Local)
        }
        noEndAtAll()
        mediaOpened(times = 0)
    }

    @Test
    fun `an ACK before the hang-up opens the call, and the hang-up ends it at once`() {
        val vm = answered()
        joins.removeFirst().complete(joined)

        mediaOpened(times = 1)
        assertThat(vm.state.value.status).isEqualTo(CallStatus.CONNECTING)

        vm.hangUp()

        endsSent(times = 1)
        assertThat(vm.state.value.endReason).isEqualTo(CallEndReason.Local)
    }

    @Test
    fun `an ACK that lands after the caller hung up opens no media and sends no end`() {
        val vm = answered()
        endedCalls.tryEmit(CallEndedSignal(callId = "in-1", event = CallEvent.RemoteHangUp))
        assertThat(vm.state.value.endReason).isEqualTo(CallEndReason.Remote)

        joins.removeFirst().complete(joined)

        mediaOpened(times = 0)
        noEndAtAll()
        assertThat(vm.state.value.endReason).isEqualTo(CallEndReason.Remote)
    }

    @Test
    fun `the first join's late ACK leaves the same call answered again alone`() {
        val vm = answered()
        vm.hangUp()
        vm.dismiss()
        answered(vm)

        joins.removeFirst().complete(joined)

        mediaOpened(times = 0)
        noEndAtAll()
        assertThat(vm.state.value.status).isEqualTo(CallStatus.CONNECTING)

        joins.removeFirst().complete(joined)

        mediaOpened(times = 1)
        noEndAtAll()
    }

    @Test
    fun `a hang-up owed when the screen goes away is sent rather than lost`() {
        val store = ViewModelStore()
        val built = vm()
        val screen = ViewModelProvider(store, object : ViewModelProvider.Factory {
            @Suppress("UNCHECKED_CAST")
            override fun <T : ViewModel> create(modelClass: Class<T>): T = built as T
        })[CallViewModel::class.java]
        answered(screen)
        screen.hangUp()
        noEndAtAll()

        store.clear()

        endsSent(times = 1)
        mediaOpened(times = 0)
    }

    // --- QA #22519 : témoins ajoutés par la revue indépendante ---

    @Test
    fun `a refused join with nobody hanging up still fails the call and sends no end`() {
        val vm = answered()

        joins.removeFirst().complete(CallJoinResult.Failure("boom", code = "INTERNAL_ERROR"))

        assertThat(vm.state.value.status).isEqualTo(CallStatus.ENDED)
        assertThat(vm.state.value.endReason).isEqualTo(CallEndReason.Failed("boom"))
        mediaOpened(times = 0)
        noEndAtAll()
    }

    @Test
    fun `the late ACK of a call the peer ended does not fail the next call answered here`() {
        val vm = answered()
        endedCalls.tryEmit(CallEndedSignal(callId = "in-1", event = CallEvent.RemoteHangUp))
        vm.dismiss()
        vm.start(incoming.copy(callId = "in-2"))
        vm.accept()

        joins.removeFirst().complete(CallJoinResult.Failure("Call ended", code = "CALL_ENDED", endReason = "completed"))
        assertThat(vm.state.value.status).isEqualTo(CallStatus.CONNECTING)
        mediaOpened(times = 0)

        joins.removeFirst().complete(joined)
        verify(exactly = 1) {
            coordinator.startIncoming(any(), "in-2", any(), any(), any(), any(), any(), any(), any(), any())
        }
        mediaOpened(times = 1)
        noEndAtAll()
    }

    @Test
    fun `a hang-up of the same call answered again waits for its own join, not the first one`() {
        val vm = answered()
        vm.hangUp()
        vm.dismiss()
        answered(vm)

        joins.removeFirst().complete(joined)
        vm.hangUp()
        noEndAtAll()

        joins.removeFirst().complete(joined)
        endsSent(times = 1)
        mediaOpened(times = 0)
    }

    @Test
    fun `a decline that lands while the join awaits its ACK still ends the call once and opens no media`() {
        val vm = answered()
        vm.decline()
        noEndAtAll()

        joins.removeFirst().complete(joined)

        verify(exactly = 1) { signalManager.emitEndAcked("in-1", any(), any()) }
        mediaOpened(times = 0)
        assertThat(vm.state.value.status).isEqualTo(CallStatus.ENDED)
    }
}
