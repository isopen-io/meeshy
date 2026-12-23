package me.meeshy.app.calls

import io.mockk.Runs
import io.mockk.coEvery
import io.mockk.every
import io.mockk.just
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
 * #25855 — le pair WebRTC ne peut pas s'ouvrir (relais TURN exigé et absent, `WebRtcError.RelayRequired`) : la
 * passerelle l'apprend par UN `call:end` « failed », comme le web (`engine.ts`, `onRelayMissing`) et comme iOS
 * (`failCall` → `abandonOnServer`). Sans lui, elle ne l'apprenait qu'au ramassage : l'appelé qui venait de décrocher
 * recevait un « appel manqué », et l'appelé d'un appelant en échec sonnait pour rien.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CallViewModelSetupFailedTest {

    private val dispatcher = UnconfinedTestDispatcher()
    private val signalManager: CallSignalManager = mockk(relaxed = true)
    private val coordinator: WebRtcCallCoordinator = mockk(relaxed = true)
    private val sessionRepository: SessionRepository = mockk(relaxed = true)
    private val joins = ArrayDeque<CompletableDeferred<CallJoinResult>>()
    private val initiates = ArrayDeque<CompletableDeferred<CallInitiateResult>>()
    private val setupFailures = mutableListOf<((String) -> Unit)?>()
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
        peerId = "ada", peerName = "Ada", isVideo = false, isOutgoing = false, conversationId = "conv-1", callId = "in-1",
    )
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
        every { coordinator.onSetupFailed = captureNullable(setupFailures) } just Runs
        coEvery { signalManager.emitJoinAwaitingAck(any()) } coAnswers {
            CompletableDeferred<CallJoinResult>().also(joins::addLast).await()
        }
        coEvery { signalManager.emitInitiate(any(), any()) } coAnswers {
            CompletableDeferred<CallInitiateResult>().also(initiates::addLast).await()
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
        silentTurnCredentials(signalManager),
        testGroupTitleWording,
        CallEndReconciler(signalManager),
        CallTeardownController(emptySet()),
    )

    /** Le coordinateur dit que le pair n'a pas pu s'ouvrir, par le rappel que la session lui a confié. */
    private fun mediaSetupFails() = setupFailures.filterNotNull().last().invoke("relay required")

    private fun answered(): CallViewModel = vm().also { vm ->
        vm.start(incoming)
        vm.accept()
        joins.removeFirst().complete(CallJoinResult.Success(turn))
    }

    @Test
    fun `an answered call whose media cannot open ends once on the wire as failed`() {
        answered()

        mediaSetupFails()

        verify(exactly = 1) { signalManager.emitEndAcked("in-1", "failed", any()) }
        verify(exactly = 1) { signalManager.emitEndAcked(any(), any(), any()) }
        verify(exactly = 0) { signalManager.emitEnd(any(), any()) }
    }

    @Test
    fun `a caller whose media cannot open while it rings ends once on the wire as failed`() {
        val vm = vm()
        vm.start(outgoing)
        initiates.removeFirst().complete(
            CallInitiateResult.Success(CallInitiateAck(callId = "out-1", iceServers = turn, ttlSeconds = 3_600)),
        )

        mediaSetupFails()

        verify(exactly = 1) { signalManager.emitEndAcked("out-1", "failed", any()) }
        verify(exactly = 1) { signalManager.emitEndAcked(any(), any(), any()) }
    }

    @Test
    fun `a media failure reported after the hang-up keeps the hang-up as the only end`() {
        val vm = answered()
        vm.hangUp()

        mediaSetupFails()

        verify(exactly = 1) { signalManager.emitEndAcked("in-1", null, any()) }
        verify(exactly = 1) { signalManager.emitEndAcked(any(), any(), any()) }
    }
}
