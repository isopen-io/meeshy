package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import io.mockk.slot
import io.mockk.verify
import io.mockk.verifyOrder
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.call.CallCameraEvent
import me.meeshy.sdk.model.call.CallCue
import me.meeshy.sdk.model.call.CallEvent
import me.meeshy.sdk.model.call.CallInitiateAck
import me.meeshy.sdk.model.call.CallInitiateResult
import me.meeshy.sdk.model.call.CallJoinResult
import me.meeshy.sdk.model.call.CallQualitySample
import me.meeshy.sdk.model.call.CallSound
import me.meeshy.sdk.model.call.CallVideoFallback
import me.meeshy.sdk.model.call.IceServersRefreshedPayload
import me.meeshy.sdk.model.call.TelecomConnectionUpdate
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.AppStatePresenceReporter
import me.meeshy.sdk.socket.CallSignalManager
import org.junit.After
import org.junit.Before
import org.junit.Test

/**
 * #25702 — the camera the system takes away mid-call (another application, an error, a freeze), as iOS
 * `applyCameraSuspension`: the peer hears `call:toggle-video(false)` at once, the camera is reopened when it is free
 * again and the call visible, its first image says `true`, and a camera that shows nothing falls back to audio.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CallViewModelCameraInterruptionTest {

    private val dispatcher = UnconfinedTestDispatcher()
    private val signalManager: CallSignalManager = mockk(relaxed = true)
    private val coordinator: WebRtcCallCoordinator = mockk(relaxed = true)
    private val sessionRepository: SessionRepository = mockk(relaxed = true)
    private val socket = MutableStateFlow(true)
    private val cameraFree = MutableStateFlow(false)
    private val appForeground = MutableStateFlow<Boolean?>(true)
    private val cameraEvents = slot<(CallCameraEvent) -> Unit>()
    private val fallbacks = mutableListOf<CallVideoFallback>()
    private val appStatePresence: AppStatePresenceReporter = mockk {
        every { foreground } returns appForeground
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
    private val outgoingVideo =
        CallConfig(peerId = "callee", peerName = "Alice", isVideo = true, isOutgoing = true, conversationId = "conv-1")

    private class HeldCall(onHold: Boolean) : CallHolding by CallHolding.Inert {
        override val isOnHold: StateFlow<Boolean> = MutableStateFlow(onHold)
    }

    @Before
    fun setUp() {
        Dispatchers.setMain(dispatcher)
        every { signalManager.events } returns MutableSharedFlow()
        every { signalManager.incomingOffers } returns MutableSharedFlow()
        every { signalManager.endedCalls } returns MutableSharedFlow()
        every { signalManager.iceServersRefreshed } returns MutableSharedFlow<IceServersRefreshedPayload>()
        every { signalManager.callErrors } returns MutableSharedFlow<me.meeshy.sdk.model.call.CallErrorSignal>()
        every { signalManager.qualityAlerts } returns MutableSharedFlow()
        every { signalManager.screenCaptureAlerts } returns MutableSharedFlow()
        every { signalManager.translatedSegments } returns MutableSharedFlow()
        every { signalManager.mediaToggles } returns MutableSharedFlow()
        every { signalManager.participantArrivals } returns MutableSharedFlow()
        every { signalManager.participantLeft } returns MutableSharedFlow()
        every { signalManager.socketConnected } returns socket
        every { sessionRepository.currentUser } returns MutableStateFlow(mockk { every { id } returns "me" })
        every { coordinator.watchCamera(any(), capture(cameraEvents)) } returns Unit
        every { coordinator.cameraAvailability() } returns cameraFree
        every { coordinator.resumeCamera() } returns true
        coEvery { signalManager.emitInitiate(any(), any()) } returns
            CallInitiateResult.Success(CallInitiateAck(callId = "call-1"))
        coEvery { signalManager.emitJoinAwaitingAck(any()) } returns CallJoinResult.Success(emptyList())
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    private fun vm(hold: CallHolding = CallHolding.Inert) = CallViewModel(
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
        videoFallbackAnnouncer = object : CallVideoFallbackAnnouncer {
            override fun announce(fallback: CallVideoFallback) {
                fallbacks += fallback
            }
        },
        hold = hold,
    )

    private fun connectedVideo(hold: CallHolding = CallHolding.Inert): CallViewModel = vm(hold).apply {
        start(outgoingVideo)
        onSignal(CallEvent.ParticipantJoined())
        onSignal(CallEvent.RemoteAnswer)
        onSignal(CallEvent.MediaConnected)
    }

    private fun camera(event: CallCameraEvent) = cameraEvents.captured(event)

    @Test
    fun `a camera taken by another application tells the peer at once and waits for it to be free`() {
        val vm = connectedVideo()

        camera(CallCameraEvent.Disconnected)

        verify(exactly = 1) { signalManager.emitToggleVideo("call-1", enabled = false) }
        verify { coordinator.setCameraEnabled(false) }
        verify(exactly = 0) { coordinator.resumeCamera() }
        assertThat(vm.state.value.isCameraOn).isTrue()
    }

    @Test
    fun `the camera free again is reopened, and its first image tells the peer it is on`() {
        connectedVideo()
        camera(CallCameraEvent.Error)

        cameraFree.value = true
        verify(exactly = 1) { coordinator.resumeCamera() }
        verify(exactly = 0) { signalManager.emitToggleVideo(any(), enabled = true) }

        camera(CallCameraEvent.FirstFrame)
        verifyOrder {
            signalManager.emitToggleVideo("call-1", enabled = false)
            signalManager.emitToggleVideo("call-1", enabled = true)
        }
    }

    @Test
    fun `a reopened camera that shows nothing falls back to audio and says so`() {
        val vm = connectedVideo()
        camera(CallCameraEvent.Freezed)
        cameraFree.value = true

        dispatcher.scheduler.advanceTimeBy(CallCameraRecovery.FRAME_TIMEOUT_MS + 1)
        dispatcher.scheduler.runCurrent()

        assertThat(vm.state.value.isCameraOn).isFalse()
        assertThat(fallbacks).containsExactly(CallVideoFallback.CameraLost)
        verify(exactly = 0) { signalManager.emitToggleVideo(any(), enabled = true) }
    }

    @Test
    fun `a call hidden in the background waits for the foreground before reopening the camera`() {
        connectedVideo()
        camera(CallCameraEvent.Disconnected)
        appForeground.value = false

        cameraFree.value = true
        verify(exactly = 0) { coordinator.resumeCamera() }

        appForeground.value = true
        verify(exactly = 1) { coordinator.resumeCamera() }
    }

    @Test
    fun `a camera reopened just before the call is hidden stops again and says nothing until the call is back`() {
        connectedVideo()
        camera(CallCameraEvent.Disconnected)
        cameraFree.value = true
        appForeground.value = false

        camera(CallCameraEvent.FirstFrame)

        verify(exactly = 0) { signalManager.emitToggleVideo(any(), enabled = true) }
        verify(exactly = 2) { coordinator.setCameraEnabled(false) }
        assertThat(fallbacks).isEmpty()

        appForeground.value = true
        verify(exactly = 2) { coordinator.resumeCamera() }
        camera(CallCameraEvent.FirstFrame)
        verify(exactly = 1) { signalManager.emitToggleVideo("call-1", enabled = true) }
    }

    @Test
    fun `the camera cannot be flipped or chosen while the system holds it, as iOS`() {
        val vm = connectedVideo()
        camera(CallCameraEvent.Disconnected)

        vm.flipCamera()
        vm.selectCamera("back-wide")

        verify(exactly = 0) { coordinator.switchCamera(any()) }
        verify(exactly = 0) { coordinator.cameraZoom }
        assertThat(vm.state.value.isFrontCamera).isTrue()
    }

    @Test
    fun `a camera the user turned off says nothing when the system takes it`() {
        val vm = connectedVideo()
        vm.toggleCamera()

        camera(CallCameraEvent.Disconnected)
        cameraFree.value = true

        verify(exactly = 1) { signalManager.emitToggleVideo("call-1", enabled = false) }
        verify(exactly = 0) { coordinator.resumeCamera() }
    }

    @Test
    fun `the socket's return during an interruption says the camera is off`() {
        connectedVideo()
        camera(CallCameraEvent.Disconnected)

        socket.value = false
        socket.value = true

        verify(exactly = 2) { signalManager.emitToggleVideo("call-1", enabled = false) }
        verify(exactly = 0) { signalManager.emitToggleVideo(any(), enabled = true) }
    }

    @Test
    fun `the socket's return during a hold says the camera is off, as iOS`() {
        connectedVideo(hold = HeldCall(onHold = true))

        socket.value = false
        socket.value = true

        verify(exactly = 1) { signalManager.emitToggleVideo("call-1", enabled = false) }
        verify(exactly = 0) { signalManager.emitToggleVideo(any(), enabled = true) }
    }
}
