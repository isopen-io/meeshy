package me.meeshy.app.calls

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.call.ActiveCallIdentity
import me.meeshy.sdk.model.call.CallMediaChannel
import me.meeshy.sdk.model.call.group.GroupCallRoster
import me.meeshy.sdk.model.call.CallEndedSignal
import me.meeshy.sdk.model.call.CallResumePolicy
import me.meeshy.sdk.model.call.CallEvent
import me.meeshy.sdk.model.call.CallInitiateResult
import me.meeshy.sdk.model.call.CallJoinResult
import me.meeshy.sdk.model.call.CallMediaTogglePayload
import me.meeshy.sdk.model.call.CallParticipantNames
import me.meeshy.sdk.model.call.CallIdentity
import me.meeshy.sdk.model.call.CallPreflightDecision
import me.meeshy.sdk.model.call.CallPreviewPhase
import me.meeshy.sdk.model.call.CallStartAdmission
import me.meeshy.sdk.model.call.CallRejoinMedia
import me.meeshy.sdk.model.call.CallRejoinStep
import me.meeshy.sdk.model.call.CallRetryPolicy
import me.meeshy.sdk.model.call.CallSound
import me.meeshy.sdk.model.call.CallSoundPolicy
import me.meeshy.sdk.model.call.CallSignalingRejoinLaw
import me.meeshy.sdk.model.call.CallState
import me.meeshy.sdk.model.call.CallVideoFallback
import me.meeshy.sdk.model.call.CallVideoNotice
import me.meeshy.sdk.model.call.CallStateMachine
import me.meeshy.sdk.call.CallCameraEvent
import me.meeshy.sdk.model.call.CallCameraInterruptionLaw
import me.meeshy.sdk.call.RingIceServers
import me.meeshy.sdk.model.call.CallTurnCredentialsLaw
import me.meeshy.sdk.model.call.IceServersRefreshedPayload
import me.meeshy.sdk.model.call.SocketIceServer
import me.meeshy.sdk.model.call.TurnRefreshIceAction
import me.meeshy.sdk.model.call.ConnectionQuality
import me.meeshy.sdk.model.call.TelecomCallPolicy
import me.meeshy.sdk.model.call.camera.CameraFacing
import me.meeshy.sdk.model.call.group.GroupCallTitle
import me.meeshy.sdk.model.call.group.text
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.AppStatePresenceReporter
import me.meeshy.sdk.socket.CallSignalManager
import javax.inject.Inject
import org.webrtc.VideoTrack

/**
 * UDF ViewModel driving the pure [CallStateMachine], folded onto the live
 * transport. It owns the current [CallState], the local [CallMedia] intent and the
 * server [callId] every outbound emit is keyed by, republishing an immutable
 * [CallUiState] via [CallPresenter]: it **folds in** remote signalling, **places**
 * an outgoing call (the ring shows instantly, the ACK mints the real id) and
 * **fans out** local actions. Every *decision* lives in the FSM and the presenter;
 * the other slices of the call have an owner this class only sequences
 * ([CallPeerIndicatorsController], [CallWaitingController],
 * [CallWatchdogsController], [CallAnalyticsController]), and capabilities beyond
 * the core call plug into [extensions].
 */
@HiltViewModel
class CallViewModel @Inject constructor(
    private val signalManager: CallSignalManager,
    private val coordinator: WebRtcCallCoordinator,
    private val sessionRepository: SessionRepository,
    private val ticker: CallSecondsTicker,
    private val toneController: CallToneController,
    private val telecomReporter: TelecomCallReporter,
    private val qualitySampler: CallQualitySampler,
    private val appStatePresence: AppStatePresenceReporter,
    private val peers: CallPeerIndicatorsController,
    private val waiting: CallWaitingController,
    private val watchdogs: CallWatchdogsController,
    private val analytics: CallAnalyticsController,
    /** The seams capabilities plug into; the call screen reads the UI ones from here. */
    val extensions: CallExtensionPoints,
    private val ongoing: CallOngoingController,
    private val peerVisuals: CallPeerVisualSource,
    private val preview: CallPreviewCoordinator,
    private val turnCredentials: CallTurnCredentialsController,
    private val groupTitleWording: GroupCallTitleWordingSource,
    private val endReconciler: CallEndReconciler,
    private val teardown: CallTeardownController,
    private val videoFallbackAnnouncer: CallVideoFallbackAnnouncer = CallVideoFallbackAnnouncer.None,
    private val pictureInPicture: CallPictureInPictureCoordinator = CallPictureInPictureCoordinator(),
    private val reliability: CallReliability = CallReliability.Inert,
    private val preflightAnnouncer: CallPreflightAnnouncer = CallPreflightAnnouncer.None,
    private val ringGuard: CallRingGuarding = CallRingGuarding.Inert,
    private val hold: CallHolding = CallHolding.Inert,
    private val ringSilencer: CallRingSilencing = CallRingSilencing.Inert,
    private val conversationBinding: CallConversationBinding = CallConversationBinding(),
    private val ringIceServers: RingIceServers = RingIceServers(),
    private val ringWarmup: CallRingWarming = CallRingWarming.Inert,
    private val resumeLedger: CallResumeLedger = CallResumeLedger(),
    internal val voicemailSeal: CallVoicemailSeal = CallVoicemailSeal(),
    private val takeOvers: CallTakeOverLedger = CallTakeOverLedger(),
) : ViewModel() {

    /** Appel établi, socket de signalisation tombée : la bannière « Signalisation interrompue » (le média tient). */
    val signalingDegraded: StateFlow<Boolean> get() = reliability.signalingDegraded

    /** #24140 — le réseau de l'appareil est absent pendant l'appel (après l'antirebond de [CallNetworkWatcher]) : l'icône « réseau perdu ». */
    val networkLost: StateFlow<Boolean> get() = reliability.networkLost

    /** The local user id used as the `from` on every outbound WebRTC signal. */
    private val selfId: String get() = sessionRepository.currentUser.value?.id.orEmpty()

    /** Ma caméra d'avant le décroché, pour la vignette de l'écran entrant (P17.4). */
    private val selfPreview = CallSelfPreview(coordinator)

    /** Le micro coupé choisi avant de décrocher (P17.8) : posé après la réponse, remis à zéro à chaque appel. */
    private var answerMuted: Boolean = false

    /** Cet appel est né d'un geste « Rejoindre » ([CallTakeOverLedger]) : son join le reprend, et rien ne sonne pour lui. */
    private var takesOver: Boolean = false

    /** Set on accept; the callee starts its media once fresh ICE servers land. */
    private var awaitingIncomingIce: Boolean = false

    private var config: CallConfig = CallConfig.EMPTY
    private var media: CallMedia = CallMedia()
    private var callState: CallState = CallState.Idle

    /** Le contexte complet du dernier appel SORTANT, tel que composé : ce que « Réessayer » rejoue (iOS `lastOutgoingContext`). */
    private var lastOutgoing: CallConfig? = null

    /** The loop currently asked of [toneController]; dedups redundant `setLoop` calls. */
    private var activeLoop: CallSound = CallSound.None

    /** The id every outbound emit is keyed by: from the incoming config, or minted by [start]. */
    private var callId: String = ""

    /** Chaque [start] admis ouvre une génération : un accusé de `call:initiate` d'une génération passée n'y touche pas. */
    private var startGeneration = 0

    /** Les `call:join` des décrochés qui attendent leur accusé : une fin demandée pendant l'attente y est due, pas émise (#23376). */
    private var joinFlights: List<CallJoinFlight> = emptyList()

    /** Les `call:initiate` qui attendent leur accusé, lancés hors de l'écran : quitté avant, l'appel se ferme quand même (#22400). */
    private val initiateFlights = CallInitiateFlights(endReconciler)

    /** Seconds of connected media, ticked once the call reaches [CallState.Connected]. */
    private var elapsedSeconds: Long = 0L
    private var mediaEstablished = false

    /** The 1-Hz timer job; alive only while media is (or was) flowing this call. */
    private var tickerJob: Job? = null

    /** The latest connection-quality indicator tier, or `null` until a sample arrives. */
    private var connectionQuality: ConnectionQuality? = null

    /** Collects [CallQualitySampler.samples]; alive only while media is flowing. */
    private var qualityJob: Job? = null

    /** La caméra suit l'application : suspendue en arrière-plan, reprise au retour sauf fenêtre flottante. */
    private val lifecycle = CallLifecycleController(
        inPictureInPicture = { pictureInPicture.inPip.value },
        setCapture = { enabled -> coordinator.setCameraEnabled(enabled) },
        announceVideo = { enabled -> emitIfIdentified { signalManager.emitToggleVideo(it, enabled = enabled) } },
        fallBackToAudio = ::continueAudioOnlyAfterCameraLoss,
    )

    /** La reprise de la caméra retirée par le système, confirmée par sa première image (iOS : fin d'interruption). */
    private val cameraRecovery = CallCameraRecovery(viewModelScope)

    /** La mise en attente lit l'appel et lui commande la vidéo sortante (jamais l'intention de l'utilisateur). */
    private val holdHost = object : CallHoldHost {
        override val isVideoCall get() = config.isVideo
        override val userCameraOn get() = media.isCameraOn
        override val survivalSuspended get() = videoAutoPaused
        override val backgroundSuspended get() = lifecycle.isSuspended
        override val hidden get() = lifecycle.isHidden
        override fun setCapture(enabled: Boolean) = coordinator.setCameraEnabled(enabled)
        override fun announceVideo(enabled: Boolean) = emitIfIdentified { signalManager.emitToggleVideo(it, enabled = enabled) }
        override fun adoptBackgroundSuspension() = lifecycle.adoptSuspension()
        override fun reevaluateLifecycle() = lifecycle.reevaluate(config.isVideo, media.isCameraOn)
        override fun onHoldChanged() = publish()
    }

    /** `true` quand la vidéo est née en plein appel (audio vers vidéo) : la couper la ramène à l'audio, caméra libérée. */
    private var videoUpgradedMidCall: Boolean = false

    /** `true` quand l'écran est passé en vidéo parce que le pair a allumé sa caméra : la mienne n'existe pas encore. */
    private var localCameraPending: Boolean = false

    /** `true` while the app itself froze the outgoing video ([CallVideoHealth]). */
    private var videoAutoPaused: Boolean = false

    private var videoNotice: CallVideoNotice = CallVideoNotice.None

    /**
     * The name of a group call once its primary left (#13768, iOS `groupCallTitleDidChange` → `remoteUsername`): the
     * header, the pill and the ongoing-call notification all read it. Kept until the next [start], like iOS.
     */
    private var groupTitle: GroupCallTitle? = null
    private var groupRoster: GroupCallRoster = GroupCallRoster(localUserId = "")

    /** The signalling socket's last known edge (`null` before the first), and the rejoin it started (#13765). */
    private var socketWasConnected: Boolean? = null
    private var rejoinJob: Job? = null

    /** Le média d'un appel ne se libère qu'une fois : le démontage de l'arête `Ended` et les sorties directes se recoupent. */
    private var mediaReleased = false

    private fun releaseMedia() {
        cameraRecovery.cancel()
        selfPreview.handedOff()
        if (mediaReleased) return
        mediaReleased = true
        coordinator.end()
    }

    /** Aucune tâche de la session ne survit à l'appel (le chrono, la qualité, la reprise de socket). */
    private fun cancelSessionJobs() {
        stopTicker()
        stopQuality()
        rejoinJob?.cancel()
        rejoinJob = null
    }

    /** iOS `isResumingCall` : l'appel REPRIS au lancement ([CallResumeLedger]) tant que son média n'est pas rétabli. */
    private val isResumingCall: Boolean get() = resumeLedger.isResuming(callId) && !mediaEstablished

    private val errors = CallErrorController(signalManager, turnCredentials) { rejoinJob?.isActive == true || isResumingCall }

    /** What the collaborators may read of this session, and the one door back into it. */
    private val host = object : CallSessionHost {
        override val scope: CoroutineScope get() = viewModelScope
        override val config: CallConfig get() = this@CallViewModel.config
        override val callId: String get() = this@CallViewModel.callId
        override val selfId: String get() = this@CallViewModel.selfId
        override val callState: CallState get() = this@CallViewModel.callState
        override val elapsedSeconds: Long get() = this@CallViewModel.elapsedSeconds
        override fun dispatch(event: CallEvent) = this@CallViewModel.dispatch(event)
        override fun endMedia() = releaseMedia()
        // Une fin décidée par un collaborateur est un échec : celui d'une reprise se tait, la grâce du serveur décide (iOS `abandonOnServer`).
        override fun endOnWire(reason: String?) {
            if (CallResumePolicy.failureTellsWire(isResumingCall)) this@CallViewModel.endOnWire(reason)
        }
        override val isResumingCall: Boolean get() = this@CallViewModel.isResumingCall
        override fun cancelSessionJobs() = this@CallViewModel.cancelSessionJobs()
        override fun restartMediaIce() = coordinator.retryIceRestart()
        override fun publish() = this@CallViewModel.publish()
        override fun routesGroupMediaToggle(toggle: CallMediaTogglePayload): Boolean =
            coordinator.routesGroupMediaToggle(toggle)
        override val isGroupCall: Boolean get() = coordinator.isGroupCall
        override val joinedAtRing: Boolean get() = ringWarmup.joinedAtRing(callId)
    }

    private val _state = MutableStateFlow(CallPresenter.present(callState, config, media, elapsedSeconds))
    val state: StateFlow<CallUiState> = _state.asStateFlow()

    private val _peerVisual = MutableStateFlow(CallPeerVisual.EMPTY)

    /** La photo, le contour équipé et la bannière du correspondant ([CallPeerVisualSource]), cache d'abord. */
    val peerVisual: StateFlow<CallPeerVisual> = _peerVisual.asStateFlow()

    /** Résout le visuel de l'appel en cours ; remplacé à chaque [start]. */
    private var peerVisualJob: Job? = null

    /**
     * The inputs of the call in flight — read by the app shell to rebuild the call
     * route when the floating pill re-opens a minimised call (the Activity-scoped
     * instance is reused, so the screen's re-entrant [start] is inert).
     * [CallConfig.EMPTY] while idle.
     */
    val activeConfig: CallConfig get() = config

    /** L'aperçu avant décroché (#8480) : la vidéo de l'appelant chez l'appelé, l'exposition chez l'appelant. */
    val previewUi: StateFlow<CallPreviewUi> get() = preview.ui

    init {
        preview.attach(viewModelScope, ::onPreviewAudible)
        coordinator.onRemoteBye = { onRemoteBye() }
        coordinator.onSetupFailed = { message -> errors.setupFailed(host, message) }
        coordinator.onRemoteOfferApplied = watchdogs::onOfferApplied
        coordinator.onPrimaryVacated = ::onPrimaryVacated
        coordinator.isCallConnected = { callState is CallState.Connected }
        coordinator.onVideoUnavailable = ::onVideoUnavailable
        coordinator.onThermalCritical = ::onThermalCritical
        coordinator.onAudioFocusChanged = hold::onAudioFocus
        hold.attach(holdHost)
        peers.attach(host)
        waiting.attach(host)
        watchdogs.attach(host) { reliability.catchUpConnected() }
        ringGuard.attach(host)
        ringWarmup.attach(host, coordinator)
        reliability.attach(host, coordinator)
        analytics.attach(host)
        reliability.observeNetworkEdges(analytics::onNetworkEdge)
        turnCredentials.attach(host)
        errors.attach(host)
        ongoing.attach(viewModelScope, state, onHangUp = ::hangUp, onToggleMute = ::toggleMute, onAnswer = ::accept, onDecline = ::decline,
            callIds = { activeCallId to activeConfig.conversationId })
        viewModelScope.launch {
            signalManager.events.collect(::onRemoteEvent)
        }
        viewModelScope.launch {
            signalManager.endedCalls.collect(::onRemoteEnded)
        }
        viewModelScope.launch {
            signalManager.iceServersRefreshed.collect(::onIceServersRefreshed)
        }
        viewModelScope.launch {
            signalManager.participantArrivals.collect(coordinator::onParticipantArrival)
        }
        viewModelScope.launch {
            signalManager.participantLeft.collect(coordinator::onParticipantLeft)
        }
        viewModelScope.launch {
            appStatePresence.foreground.collect(::onAppStateChanged)
        }
        coordinator.watchCamera(viewModelScope, ::onCameraEvent)
        viewModelScope.launch {
            extensions.videoHealth.isVideoAutoPaused.collect(::onVideoHealthChanged)
        }
        viewModelScope.launch {
            extensions.videoHealth.videoNotice.collect(::onVideoNoticeChanged)
        }
        viewModelScope.launch {
            signalManager.mediaToggles.collect(::onPeerEscalatedToVideo)
        }
        viewModelScope.launch {
            signalManager.socketConnected.collect(::onSocketConnection)
        }
        viewModelScope.launch {
            coordinator.groupMesh.map { it.title }.distinctUntilChanged().collect(::onGroupTitle)
        }
        viewModelScope.launch {
            coordinator.groupMesh.map { it.roster }.distinctUntilChanged().collect(::onGroupRoster)
        }
        viewModelScope.launch {
            conversationBinding.bound.filter { it.isRebranched }.collect { coordinator.moveToConversation(it.callId, it.conversationId) }
        }
    }

    private fun onGroupRoster(next: GroupCallRoster) {
        if (next == groupRoster) return
        groupRoster = next
        publish()
    }

    private fun onGroupTitle(title: GroupCallTitle?) {
        if (title == null || title == groupTitle) return
        groupTitle = title
        publish()
    }

    /**
     * The signalling socket came back during a call (#13765, iOS `CallSignalingRouter.observeSocketReconnect`):
     * the gateway took the dropped socket out of the room and forgot its media, so the call joins again WITH the
     * ACK and only then says its camera and microphone and takes the ACK's fresh TURN set
     * ([CallSignalingRejoinLaw]). The media path is the ICE restart's (held: said so, #26279); the share re-announces.
     */
    private fun onSocketConnection(connected: Boolean) {
        val returned = CallSignalingRejoinLaw.returns(socketWasConnected, connected)
        socketWasConnected = connected
        if (!returned || !CallSignalingRejoinLaw.rejoins(callState, callId)) return
        val joining = callId
        rejoinJob?.cancel()
        rejoinJob = viewModelScope.launch {
            val result = signalManager.emitJoinAwaitingAck(joining, mediaConnectionKept = coordinator.holdsConnection)
            if (!callState.isActive || callId != joining) return@launch
            CallSignalingRejoinLaw.plan(result, rejoinMedia())
                .forEach { applyRejoin(joining, it) }
            // iOS cancels the periodic refresh and asks for a fresh set on the return; Android already holds the
            // ACK's fresh set, so the deadline restarts from it (an empty set asks now, the room being joined).
            if (result is CallJoinResult.Success && callState.isActive && callId == joining) {
                turnCredentials.afterConfigure(joining, result.iceServers)
            }
        }
    }

    private fun applyRejoin(joined: String, step: CallRejoinStep) {
        when (step) {
            is CallRejoinStep.End -> onRemoteEnded(CallEndedSignal(joined, step.event))
            is CallRejoinStep.AnnounceVideo -> signalManager.emitToggleVideo(joined, enabled = step.enabled)
            is CallRejoinStep.AnnounceAudio -> signalManager.emitToggleAudio(joined, enabled = step.enabled)
            is CallRejoinStep.RefreshIceServers -> coordinator.updateIceServers(step.servers)
        }
    }

    /** The app froze (or released) the outgoing video — only the UI state changes. */
    private fun onVideoHealthChanged(paused: Boolean) {
        if (paused == videoAutoPaused) return
        videoAutoPaused = paused
        hold.onSurvivalChanged(paused)
        publish()
    }

    private fun onVideoNoticeChanged(notice: CallVideoNotice) {
        if (notice == videoNotice) return
        videoNotice = notice
        publish()
    }

    /** Ce que le retour de la socket redit au pair : l'état EFFECTIF de la caméra (iOS `effectiveVideoOn`), pas seulement le choix. */
    private fun rejoinMedia() = CallRejoinMedia(
        isMuted = media.isMuted,
        isCameraOn = media.isCameraOn,
        isCameraSuspended = lifecycle.isSuspended || hold.isOnHold.value,
    )

    /**
     * Le système retire la caméra en plein appel (autre application, erreur, gel) : la capture s'arrête et le pair apprend
     * `call:toggle-video(false)` sans que le choix de l'utilisateur change (iOS `applyCameraSuspension`). La caméra se
     * rouvre quand elle est libre, l'appel visible et hors attente ; sa première image le redit, sinon l'appel passe en audio.
     */
    private fun onCameraEvent(event: CallCameraEvent) {
        if (!event.isLoss) return cameraRecovery.onFirstFrame()
        if (!callState.isActive) return
        if (!lifecycle.onCameraLost(config.isVideo, media.isCameraOn, hold.isOnHold.value)) return
        cameraRecovery.start(
            retryAllowed = combine(coordinator.cameraAvailability(), callVisible(), hold.isOnHold) { free, visible, onHold ->
                CallCameraInterruptionLaw.mayRetry(free, visible, onHold)
            },
            restart = coordinator::resumeCamera,
            settle = { restarted -> lifecycle.onCameraRecovery(restarted, hold.isOnHold.value) },
        )
    }

    /** L'appel se voit : à l'écran (un état encore inconnu compte pour visible, comme le cycle de vie) ou en fenêtre flottante. */
    private fun callVisible() =
        combine(appStatePresence.foreground, pictureInPicture.inPip) { foreground, pip -> foreground != false || pip }

    /**
     * La reprise a échoué : la caméra reste coupée, le pair le sait déjà, l'appel continue en audio et la plaque le dit.
     * Mon intention bascule (la rallumer redevient mon geste), donc mon journal la note (#24130).
     */
    private fun continueAudioOnlyAfterCameraLoss() {
        coordinator.setCameraEnabled(false)
        media = media.copy(isCameraOn = false)
        peers.noteMyMedia(CallMediaChannel.VIDEO, false)
        publish()
        videoFallbackAnnouncer.announce(CallVideoFallback.CameraLost)
    }

    /** L'appareil est trop chaud : la caméra se coupe, le pair le voit comme une caméra coupée, l'appel continue en audio. */
    private fun onThermalCritical() {
        if (!config.isVideo || localCameraPending || !media.isCameraOn) return
        toggleCamera()
        videoFallbackAnnouncer.announce(CallVideoFallback.DeviceTooHot)
    }

    /**
     * App foreground/background during an active call: relays `call:backgrounded`
     * / `foregrounded` so the gateway extends the heartbeat grace (5 min) instead
     * of cutting the call. Inert off-call, before identification or without a session.
     */
    private fun onAppStateChanged(foreground: Boolean?) {
        if (foreground == null) return
        if (!callState.isActive || callId.isBlank()) return
        lifecycle.onAppState(foreground, isVideoCall = config.isVideo, userCameraOn = media.isCameraOn, onHold = hold.isOnHold.value)
        val self = selfId
        if (self.isBlank()) return
        if (foreground) signalManager.emitForegrounded(callId, self)
        else signalManager.emitBackgrounded(callId, self)
    }

    /**
     * Capabilities hear a remote event first (the cause), then it is folded into
     * the FSM. The caller sends its SDP offer only once the peer has joined the
     * room ([CallEvent.ParticipantJoined]) — offering earlier races the callee.
     */
    private fun onRemoteEvent(event: CallEvent) {
        // An incoming call enters through start(config) only: the socket offer carries no
        // identity here, and folding it first left the FSM ringing with a blank callId, so the
        // screen's start() was inert and « Répondre » could never join the room.
        if (event == CallEvent.ReceiveIncoming) return
        extensions.controllers.notifyRemoteEvent(event, session())
        dispatch(event)
        if (event is CallEvent.ParticipantJoined) coordinator.onParticipantJoined(event.peerId, event.mediaConnectionKept)
    }

    /**
     * A fresh TURN set landed (#13773, iOS `observeIceServerRefresh`): the connection takes it by `setConfiguration`,
     * the next refresh is armed on its lifetime, and ICE re-gathers its relays with it ([CallTurnCredentialsLaw.iceAction]).
     * A set for another call is not this call's.
     */
    private fun onIceServersRefreshed(refresh: IceServersRefreshedPayload) {
        val iceServers = refresh.iceServers
        preview.onIceServersRefreshed(iceServers)
        if (!awaitingIncomingIce) {
            if (callId.isBlank() || (refresh.callId != null && refresh.callId != callId)) return
            turnCredentials.schedule(refresh.ttl?.toLong())
            if (iceServers.isEmpty()) return
            coordinator.updateIceServers(iceServers)
            when (CallTurnCredentialsLaw.iceAction(callState)) {
                TurnRefreshIceAction.Inert -> Unit
                TurnRefreshIceAction.RearmReconnect -> coordinator.retryIceRestart()
                TurnRefreshIceAction.RestartIce -> coordinator.restartIceOnFreshCredentials()
            }
            return
        }
        awaitingIncomingIce = false
        coordinator.startIncoming(
            viewModelScope, callId, iceServers, config.peerId, selfId, config.isVideo,
            ::onMediaConnected, ::onMediaStalled, conversationId = config.conversationId,
            isGroupConversation = config.isGroupConversation,
        )
    }

    /**
     * The primary left a group call that carries on (#13740): its connection is no longer watched, so a stall it
     * caused on its way out must not leave the call « Reconnexion… » while the mesh carries everyone else.
     */
    private fun onPrimaryVacated() {
        if (callState is CallState.Reconnecting) dispatch(CallEvent.MediaConnected)
    }

    /** WebRTC reports the media path is up → advance the FSM to Connected. */
    private fun onMediaConnected() {
        telecomReporter.onMediaConnected()
        dispatch(CallEvent.MediaConnected)
    }

    /** WebRTC reports a mid-call ICE stall → FSM Reconnecting (« Reconnexion… »). */
    private fun onMediaStalled() = dispatch(CallEvent.ConnectionStalled)

    /**
     * Begin a call for [config]. Inert unless the FSM is idle, so a re-entrant
     * `start` (a recomposition re-firing the launch effect) never resets a call in
     * flight. Resets the media intent to the call's kind and adopts the config's
     * [CallConfig.callId] (blank for an outgoing call, which mints its own).
     */
    fun start(config: CallConfig) {
        // Un geste « Rejoindre » que cet écran ne prend pas (un autre appel le tient) ne survit pas à son refus.
        val gesture = takeOvers.consume(config.callId)
        when (CallStartAdmission.decide(callState, identity(), config.identity())) {
            CallStartAdmission.Inert -> return
            CallStartAdmission.Busy -> return preflightAnnouncer.busy()
            CallStartAdmission.SettleThenStart -> dispatch(CallEvent.Settle)
            CallStartAdmission.Start -> Unit
        }
        if (!callState.canStart) return
        startGeneration += 1
        lastOutgoing = config.takeIf { it.isOutgoing }
        ringGuard.reset()
        ringWarmup.reset()
        takesOver = gesture
        this.config = config
        // iOS parity (`isSpeaker = isVideo`): video defaults to the loudspeaker.
        this.media = CallMedia(isCameraOn = config.isVideo, isSpeakerOn = config.isVideo)
        lifecycle.reset()
        cameraRecovery.cancel()
        videoUpgradedMidCall = false
        localCameraPending = false
        this.callId = config.callId
        // #13815 : les relais que la sonnerie a servis à l'appelé partent à l'aperçu AVANT le décroché (iOS arme TURN dès la sonnerie).
        if (!config.isOutgoing) preview.adoptIceServers(callId, ringIceServers.servers(callId))
        this.elapsedSeconds = 0L
        this.mediaReleased = false
        this.mediaEstablished = false
        this.answerMuted = false
        selfPreview.handedOff()
        this.connectionQuality = null
        this.groupTitle = null
        turnCredentials.cancelAll()
        telecomReporter.begin(TelecomCallInfo(config.peerId, config.peerName, config.isVideo, config.isOutgoing))
        waiting.reset()
        analytics.begin()
        stopTicker()
        stopQuality()
        watchdogs.reset()
        reliability.reset()
        peers.clear()
        resolvePeerVisual(config)
        if (config.isOutgoing) return startOutgoing(config)
        dispatch(CallEvent.ReceiveIncoming)
        // Une reprise n'est pas une sonnerie : son join `onRing` serait refusé, « décroché ailleurs », avant le join du geste.
        if (!takesOver) ringWarmup.onIncomingRing(config, selfId)
    }

    private fun identity() = CallIdentity(config.conversationId, config.peerId, config.isOutgoing, callId)

    private fun CallConfig.identity() = CallIdentity(conversationId, peerId, isOutgoing, callId)

    /**
     * Un appel sortant dont les permissions viennent d'être tranchées ([CallPermissionGate.preflightOutgoing]) :
     * micro refusé, rien ne part et on le dit ; sinon l'appel part dans le type réellement composé, et une caméra
     * refusée est annoncée (toast vers les Réglages) — le pair le sait, l'appel naît en audio.
     */
    fun startAfterPreflight(config: CallConfig, decision: CallPreflightDecision) {
        when (decision) {
            CallPreflightDecision.MicrophoneDenied -> preflightAnnouncer.microphoneDenied()
            is CallPreflightDecision.Proceed -> {
                start(config.copy(isVideo = decision.isVideo))
                decision.fallback?.let(videoFallbackAnnouncer::announce)
            }
        }
    }

    /** Le visuel d'un appel précédent ne survit jamais : vide d'abord, puis ce que la source résout. */
    private fun resolvePeerVisual(config: CallConfig) {
        peerVisualJob?.cancel()
        _peerVisual.value = CallPeerVisual.EMPTY
        peerVisualJob = viewModelScope.launch {
            peerVisuals.visualFor(config).collect { _peerVisual.value = it }
        }
    }

    /**
     * Ring immediately, then place the call over the wire: the initiate ACK mints
     * the real [callId]; a rejection / timeout / bad ACK settles to `Ended(Failed)`.
     */
    private fun startOutgoing(config: CallConfig) {
        dispatch(CallEvent.StartOutgoing)
        voicemailSeal.watch(viewModelScope, config.conversationId)
        val generation = startGeneration
        viewModelScope.launch {
            val signals = signalManager
            signals.clearStaleLines(config.conversationId)
            if (generation != startGeneration || !callState.isActive) return@launch
            val result = initiateFlights.await { signals.emitInitiate(config.conversationId, config.isVideo) }
            if (generation != startGeneration || !callState.isActive) return@launch settleLateInitiate(result)
            when (result) {
                is CallInitiateResult.Success -> {
                    callId = result.ack.callId
                    ongoing.callIdsChanged()
                    coordinator.startOutgoing(
                        viewModelScope, callId, result.ack.iceServers, config.peerId, selfId,
                        config.isVideo, ::onMediaConnected, ::onMediaStalled, conversationId = config.conversationId,
                        isGroupConversation = config.isGroupConversation,
                    )
                    preview.adoptIceServers(callId, result.ack.iceServers)
                    turnCredentials.afterConfigure(callId, result.ack.iceServers, result.ack.ttlSeconds?.toLong())
                    syncPreview()
                }
                is CallInitiateResult.ServerError -> dispatch(CallEvent.ConnectionFailed(result.message))
                CallInitiateResult.Timeout -> dispatch(CallEvent.ConnectionFailed(INITIATE_TIMED_OUT))
                CallInitiateResult.Malformed -> dispatch(CallEvent.ConnectionFailed(INITIATE_MALFORMED))
            }
        }
    }

    /** iOS « ACK arrived after end » : l'appel que cet accusé a ouvert côté serveur est déjà fini ici, on le ferme. */
    private fun settleLateInitiate(result: CallInitiateResult) {
        if (result is CallInitiateResult.Success) endReconciler.end(result.ack.callId)
    }

    /**
     * « Sans vidéo » (vue P17, iOS `CallAnswerWithoutVideo`) : décrocher un appel vidéo sans jamais ouvrir ma caméra. La
     * réponse n'annonce la vidéo qu'en réception : je vois l'autre, il voit mon avatar, et rien ne part de ma caméra.
     * Allumer ma caméra ensuite passe par l'escalade ([localCameraPending]). Sur un appel audio, c'est [accept]. La caméra
     * de mon aperçu (P17.4) s'éteint dès le geste, sans attendre l'ouverture du lien.
     */
    fun acceptWithoutVideo() {
        if (config.isVideo && callState == CallState.Ringing(isOutgoing = false)) {
            localCameraPending = true
            media = media.copy(isCameraOn = false)
            selfPreview.stop()
        }
        accept()
    }

    /** Local user accepts an incoming call — answer the FSM, join the room, open the media. Once: a second tap is inert. */
    fun accept() {
        if (callState != CallState.Ringing(isOutgoing = false)) return
        dispatch(CallEvent.LocalAnswer)
        selfPreview.handedOff()
        if (callId.isBlank()) return
        val owedBefore = endReconciler.joining(callId)
        val opensCamera = config.isVideo && !localCameraPending
        // La salle est déjà rejointe depuis la sonnerie : le pair préchauffé prend l'offre retenue, sans second aller-retour.
        if (!coordinator.hasBufferedOffer(callId)) watchdogs.armOfferWatchdog()
        if (coordinator.hasWarmPair(callId)) ringWarmup.onAnswered(callId)?.let { return openIncomingMedia(it, opensCamera) }
        coordinator.holdIncomingSignals(viewModelScope, callId)
        // Join WITH the ACK (iOS emitCallJoinWithAck parity): it confirms this socket
        // is in the room AND carries the ICE servers, so media opens straight away.
        // A fire-and-forget join raced the room -> NOT_A_PARTICIPANT on answer.
        val flight = CallJoinFlight(callId, startGeneration)
        joinFlights = joinFlights + flight
        viewModelScope.launch {
            val result = signalManager.emitJoinAwaitingAck(flight.callId, takeOver = takesOver)
            joinFlights = joinFlights - flight
            if (flight.owedEnd != null || flight.generation != startGeneration || !callState.isActive) {
                return@launch settleLateJoin(flight, result)
            }
            when (result) {
                is CallJoinResult.Success -> openIncomingMedia(result.iceServers, opensCamera)
                is CallJoinResult.Failure -> {
                    owedBefore?.takeIf { CallJoinFlight.endStaysDue(result) }?.let { endReconciler.end(it.callId, it.reason) }
                    releaseMedia()
                    dispatch(CallEvent.ConnectionFailed(result.message))
                }
            }
        }
    }

    /** La salle est rejointe : le média de l'appelé s'ouvre (ou le pair de sonnerie est pris) avec les relais de l'accusé et de la sonnerie. */
    private fun openIncomingMedia(ackServers: List<SocketIceServer>, opensCamera: Boolean) {
        // Un ACK sans relais ne retire pas ceux de la sonnerie : le lien réel garde ce qu'on tenait déjà.
        val iceServers = CallTurnCredentialsLaw.effective(ackServers, ringIceServers.servers(callId))
        coordinator.startIncoming(
            viewModelScope, callId, iceServers, config.peerId, selfId, opensCamera,
            ::onMediaConnected, ::onMediaStalled, speakerOn = media.isSpeakerOn,
            conversationId = config.conversationId, isGroupConversation = config.isGroupConversation,
        )
        if (config.isVideo && !opensCamera) announceVideo(false)
        applyAnswerMuted()
        if (callState.isActive) turnCredentials.afterConfigure(callId, iceServers)
    }

    /** iOS « ACK arrived after end » côté appelé : rien ne s'ouvre ; la fin due part une fois, sauf appel fini ou rejoint. */
    private fun settleLateJoin(flight: CallJoinFlight, result: CallJoinResult) {
        val owed = flight.owedEnd ?: return
        if (!rejoined(flight) && CallJoinFlight.endStaysDue(result)) endReconciler.end(flight.callId, owed.reason)
    }

    /** Le même appel rejoint depuis (#23462) : un vol plus récent en attente, ou l'appel courant ouvert par lui. */
    private fun rejoined(flight: CallJoinFlight): Boolean = flight.rejoinedBy(joinFlights) ||
        (flight.generation != startGeneration && flight.callId == callId && callState.isActive)

    /** Une fin locale : différée tant que le `call:join` de cet appel attend son accusé, émise sinon. */
    private fun endOnWire(reason: String? = null) {
        val flight = joinFlights.lastOrNull { it.callId == callId && it.generation == startGeneration }
        if (flight != null) return flight.owe(CallOwedEnd(reason))
        emitIfIdentified { endReconciler.end(it, reason) }
    }

    /** L'écran part avant l'accusé : la fin due part maintenant, en course avec `call:join` plutôt que perdue. */
    private fun settleOwedJoinEnds() {
        joinFlights.filterNot(::rejoined).forEach { flight -> flight.owedEnd?.let { endReconciler.end(flight.callId, it.reason) } }
        joinFlights = emptyList()
    }

    /** P17.9 : le micro coupé de la barre d'avant le décroché, posé juste après la réponse (jamais avant). */
    private fun applyAnswerMuted() {
        val muted = answerMuted
        answerMuted = false
        if (muted && !media.isMuted) toggleMute()
    }

    /** Local user declines a call — `rejected` until it connects (else the gateway files it missed), a plain end after. */
    fun decline() {
        val rejecting = callState == CallState.Ringing(isOutgoing = false) || callState == CallState.Connecting
        sayByeInBand()
        selfPreview.handedOff()
        dispatch(CallEvent.Reject)
        if (callState.isActive) dispatch(CallEvent.LocalHangUp)
        endOnWire(reason = END_REASON_REJECTED.takeIf { rejecting })
        releaseMedia()
    }

    /** Local user hangs up an active call — end the FSM and the call on the wire. */
    fun hangUp() {
        sayByeInBand()
        dispatch(CallEvent.LocalHangUp)
        endOnWire()
        releaseMedia()
    }

    /** iOS `endCall()` : le bye in-band AVANT Ended ; jamais en sonnerie entrante (#23540) ni dans une conversation de groupe (#23611). */
    private fun sayByeInBand() {
        val channelMayBeOpen = callState.isActive && callState != CallState.Ringing(isOutgoing = false)
        if (channelMayBeOpen && !coordinator.isGroupCall && !coordinator.isKnownGroupConversation) coordinator.sendHangupBye()
    }

    /** Feed a signalling event directly (peer joined, answer, stall, remote end…). */
    fun onSignal(event: CallEvent) = dispatch(event)

    /** Toggle the local microphone mute and signal the peer. */
    fun toggleMute() {
        media = media.copy(isMuted = !media.isMuted)
        ongoing.microphoneMuted(media.isMuted)
        publish()
        coordinator.setMuted(media.isMuted)
        announceAudio(!media.isMuted)
    }

    /** Toggle the speaker/earpiece route — purely local, the peer is never told. */
    fun toggleSpeaker() {
        media = media.copy(isSpeakerOn = !media.isSpeakerOn)
        publish()
        coordinator.setSpeakerEnabled(media.isSpeakerOn)
    }

    /** Video tracks + EGL context for [CallScreen]'s renderers (video calls only). */
    val eglBaseContext get() = coordinator.eglBaseContext

    /** Le serveur-id de l'appel en cours (vide avant que l'ACK ne le donne) : la clé par appel des surfaces. */
    val activeCallId: String get() = callId

    /** L'appel de cet appareil pour les surfaces qui l'annoncent (ligne de liste, bulle du fil) — #24244. */
    val activeCallIdentity: StateFlow<ActiveCallIdentity> get() = ongoing.identity

    /** L'appel en cours (ou qui vient de finir) est un appel de groupe : aucune messagerie ne s'y laisse (#21180). */
    val isGroupCall: Boolean get() = coordinator.isGroupCall
    val localVideoTrack get() = coordinator.localVideoTrack

    /** Le zoom de MA caméra (objectifs, pincement) : lu par les feuilles, jamais par l'écran entier. */
    val cameraZoom get() = coordinator.cameraZoom
    val remoteVideoTracks get() = coordinator.remoteVideoTracks

    /** Le niveau sonore reçu du pair (G4.2) : l'avatar caméra coupée du duo le relève toutes les 400 ms, tant qu'il est à l'écran. */
    suspend fun peerAudioLevel(): Double? = coordinator.peerAudioLevel()

    /** Le maillage d'un appel de groupe : la scène de groupe le lit (#13740). */
    val groupMesh: StateFlow<GroupCallMeshUi> get() = coordinator.groupMesh

    /** Toggle the local camera (only meaningful on a video call) and signal the peer. */
    fun toggleCamera() {
        if (hold.refusesCameraActivation(enabling = !media.isCameraOn)) return
        lifecycle.reset()
        cameraRecovery.cancel()
        if (!config.isVideo || localCameraPending) return upgradeToVideo()
        if (media.isCameraOn && videoUpgradedMidCall) return downgradeFromVideo()
        media = media.copy(isCameraOn = !media.isCameraOn)
        publish()
        coordinator.setCameraEnabled(media.isCameraOn)
        announceVideo(media.isCameraOn)
    }

    /**
     * Audio vers vidéo en plein appel (iOS `upgradeToVideo`) : la caméra est acquise, l'offre part, l'audio ne coupe
     * pas. Sans caméra ou accès refusé, l'appel reste en audio et le dit sans bloquer.
     */
    private fun upgradeToVideo() {
        if (callState !is CallState.Connected) return
        val failure = coordinator.upgradeToVideo()
        if (failure != null) return videoFallbackAnnouncer.announce(failure)
        videoUpgradedMidCall = true
        localCameraPending = false
        config = config.copy(isVideo = true)
        media = media.copy(isCameraOn = true)
        publish()
        announceVideo(true)
    }

    /** Vidéo vers audio : la caméra née en plein appel est libérée (voyant éteint) et le pair renégocie. */
    private fun downgradeFromVideo() {
        coordinator.downgradeFromVideo()
        videoUpgradedMidCall = false
        config = config.copy(isVideo = false)
        media = media.copy(isCameraOn = false)
        publish()
        announceVideo(false)
    }

    /** L'autre allume sa caméra dans un appel audio : l'écran passe en vidéo, la mienne reste éteinte jusqu'à mon choix. */
    private fun onPeerEscalatedToVideo(toggle: CallMediaTogglePayload) {
        if (toggle.mediaType != "video" || !toggle.enabled || config.isVideo) return
        if (callId.isBlank() || toggle.callId != callId || !callState.isActive) return
        if (toggle.userId != null && toggle.userId == selfId) return
        config = config.copy(isVideo = true)
        localCameraPending = true
        media = media.copy(isCameraOn = false)
        publish()
    }

    /** La caméra demandée n'a pas démarré : l'appel continue en audio, le pair voit une caméra coupée (iOS `continueAudioOnly`). */
    private fun onVideoUnavailable(fallback: CallVideoFallback) {
        media = media.copy(isCameraOn = false)
        publish()
        announceVideo(false)
        videoFallbackAnnouncer.announce(fallback)
    }

    /** Basculer la caméra avant/arrière (iOS `switchCamera`) : sans effet caméra coupée ou retirée, jamais signalé. */
    fun flipCamera() {
        if (!media.isCameraOn || lifecycle.isInterrupted) return
        val before = media.isFrontCamera
        media = media.copy(isFrontCamera = !before)
        publish()
        coordinator.switchCamera { isFront ->
            viewModelScope.launch {
                media = media.copy(isFrontCamera = isFront ?: before)
                publish()
            }
        }
    }

    /**
     * « Choisir la caméra » (iOS `selectCamera(id:)`) quand une caméra est branchée : sans effet caméra coupée ou retirée
     * par le système, jamais signalé. Le miroir de mon aperçu suit la face que la capture a réellement ouverte.
     */
    fun selectCamera(id: String) {
        if (!media.isCameraOn || lifecycle.isInterrupted) return
        val zoom = coordinator.cameraZoom
        if (!zoom.selectCamera(id)) return
        val facing = zoom.state.value.facing ?: return
        media = media.copy(isFrontCamera = facing == CameraFacing.Front)
        publish()
    }

    /** « Activer l'audio » de l'écran entrant : entendre l'appelant avant de décrocher. */
    fun togglePreviewSound() = preview.toggleSound()

    /** Ma caméra d'avant le décroché : sa piste pour MA vignette de l'écran entrant, jamais posée sur un pair. */
    val selfPreviewTrack: StateFlow<VideoTrack?> get() = selfPreview.track

    /** Caméra choisie dans la barre d'avant le décroché : ma caméra démarre pour ma vignette, ou s'éteint. */
    fun setSelfPreviewOn(on: Boolean) {
        if (callState != CallState.Ringing(isOutgoing = false)) return
        if (on) selfPreview.start() else selfPreview.stop()
    }

    /** Le micro coupé choisi dans la barre se pose juste après la réponse (P17.9) : rien n'en part avant. */
    fun answerWithMicrophoneMuted(muted: Boolean) {
        answerMuted = muted
    }

    /** Appelant : le micro que l'appelé entend avant de décrocher, retenu pour ce correspondant. */
    fun togglePreviewAudio() = preview.togglePreviewAudio()

    /** Appelant : la caméra que l'appelé voit avant de décrocher, retenue pour ce correspondant. */
    fun togglePreviewVideo() = preview.togglePreviewVideo()

    /**
     * L'appelé entend l'appelant (ou plus) : la sonnerie se tait et la route audio s'ouvre sur le
     * haut-parleur — l'écran de sonnerie est tenu devant soi, pas à l'oreille. La sonnerie ne reprend
     * pas si l'on recoupe le son, comme iOS.
     */
    private fun onPreviewAudible(audible: Boolean) {
        if (audible && activeLoop != CallSound.None) {
            activeLoop = CallSound.None
            toneController.setLoop(CallSound.None)
        }
        // P17.3, #13816 : la sonnerie d'un appel arrivé par push est celle de la notification, que le contrôleur ne tient pas.
        if (audible) ringSilencer.silence(callId)
        coordinator.routePreviewAudio(audible, isVideo = config.isVideo)
    }

    /** Ce que l'aperçu lit de l'appel : resynchronisé à chaque publication, inerte si rien n'a changé. */
    private fun syncPreview() = preview.sync(
        CallPreviewHostState(
            callId = callId,
            localUserId = selfId,
            peerUserId = config.peerId,
            phase = CallPreviewPhase.of(callState),
            isMicMuted = media.isMuted,
            isVideoEnabled = config.isVideo && media.isCameraOn,
        ),
    )

    /** Settle a terminal call back to idle (dismissing the ended screen). */
    fun dismiss() = dispatch(CallEvent.Settle)

    /**
     * « Réessayer » a transiently-failed call: settle the ended screen, then
     * re-initiate a FRESH outgoing call (blank callId → the ACK mints a new one).
     * Inert unless the ended reason is retryable — a hangup never re-dials.
     */
    fun retry() {
        val ended = callState as? CallState.Ended ?: return
        if (!CallRetryPolicy.isRetryable(ended.reason)) return
        val previous = lastOutgoing ?: return
        dispatch(CallEvent.Settle)
        start(previous.copy(callId = ""))
    }

    /** Reject the waiting call (also the resolution of the banner's 15 s auto-dismiss). */
    fun rejectWaiting() = waiting.reject()

    /**
     * End-this-and-answer (iOS `endCurrentAndAnswerPending`): dismiss the banner,
     * hang up and settle the active call, then re-present the waiting call as a
     * fresh incoming call the user answers normally.
     */
    fun acceptWaitingSwap() {
        val pending = waiting.accept() ?: return
        hangUp()
        dispatch(CallEvent.Settle)
        start(
            CallConfig(
                peerId = pending.callerId,
                peerName = pending.callerName,
                isVideo = pending.isVideo,
                isOutgoing = false,
                conversationId = pending.conversationId,
                callId = pending.callId,
                isGroupConversation = pending.isGroupConversation,
                groupTitle = pending.groupTitle,
            ),
        )
    }

    /**
     * A call ended remotely (`call:ended` / `call:missed` / `call:force-leave`), or was taken by another device of the
     * account or refused there ([yieldElsewhere]), gated on identity: the
     * **active** call's id reduces the FSM; the **waiting** call's id is
     * [waiting]'s to dismiss (the gateway fans every teardown out to every member
     * room); any other id is inert.
     */
    private fun onRemoteEnded(signal: CallEndedSignal) {
        if (signal.answeredElsewhere) return yieldElsewhere(signal) { CallResumePolicy.yieldsToAlreadyAnswered(signal.event, it) }
        if (signal.declinedElsewhere || CallResumePolicy.isDeclineFromMyAccount(signal.event, callState)) {
            return yieldElsewhere(signal, CallResumePolicy::yieldsToADeclineElsewhere)
        }
        if (callId.isNotBlank() && signal.callId == callId) {
            extensions.controllers.notifyRemoteEvent(signal.event, session())
            dispatch(signal.event)
            releaseMedia()
            return
        }
        waiting.onRemotelyEnded(signal.callId)
    }

    /**
     * Another device of the account took the call (`call:already-answered`, #25700) or refused it (#25581). Only a call
     * [yields] accepts gives way — silently, nothing goes on the wire, not even `call:analytics`; the waiting call's
     * banner is dismissed without an `emitEnd`; the active call (or any other id) is untouched.
     */
    private fun yieldElsewhere(signal: CallEndedSignal, yields: (CallState) -> Boolean) {
        if (callId.isBlank() || signal.callId != callId) {
            waiting.onRemotelyEnded(signal.callId)
            return
        }
        if (!yields(callState)) return
        analytics.forgo()
        extensions.controllers.notifyRemoteEvent(signal.event, session())
        dispatch(signal.event)
        releaseMedia()
    }

    /** In-band `bye` from the peer: instant cut; the `call:ended` fanout that follows finds the call already ended. */
    private fun onRemoteBye() {
        if (!callState.isActive) return
        dispatch(CallEvent.RemoteHangUp)
        releaseMedia()
    }

    /** My mic goes on the wire, and its real transition into my live journal (#24130). */
    private fun announceAudio(enabled: Boolean) {
        emitIfIdentified { signalManager.emitToggleAudio(it, enabled = enabled) }
        peers.noteMyMedia(CallMediaChannel.AUDIO, enabled)
    }

    /**
     * My camera goes on the wire, and its real transition into my live journal (#24130) — my INTENT only, as iOS observes
     * `isVideoEnabled`: the background and hold suspensions announce the wire directly and write no line.
     */
    private fun announceVideo(enabled: Boolean) {
        emitIfIdentified { signalManager.emitToggleVideo(it, enabled = enabled) }
        peers.noteMyMedia(CallMediaChannel.VIDEO, enabled)
    }

    /** Runs [emit] with the current [callId] only once one is known — inert otherwise. */
    private inline fun emitIfIdentified(emit: (String) -> Unit) {
        if (callId.isNotBlank()) emit(callId)
    }

    private fun session(): CallSessionInfo = CallSessionInfo(callId, config)

    private fun dispatch(event: CallEvent) {
        val previous = callState
        callState = CallStateMachine.reduce(previous, event)
        if (callState is CallState.Connected) mediaEstablished = true
        if (!callState.isActive) turnCredentials.cancelAll() else turnCredentials.onTransition(previous, callState)
        driveTone(previous, callState)
        driveTelecom(previous, callState)
        analytics.onTransition(previous, callState)
        if (callState is CallState.Ended && previous !is CallState.Ended) teardown.teardown(host)
        syncTicker()
        syncQuality()
        watchdogs.onTransition(callState)
        reliability.onTransition(callState)
        ringGuard.onTransition(callState)
        ringWarmup.onTransition(callState)
        voicemailSeal.onTransition(callState)
        peers.onTransition(callState)
        if (callState != previous) extensions.controllers.notifyTransition(previous, callState, session())
        publish()
    }

    /** Report each genuine FSM edge to the OS telecom layer; [TelecomCallPolicy] drops inert edges. */
    private fun driveTelecom(previous: CallState, next: CallState) {
        TelecomCallPolicy.plan(previous, next)?.let(telecomReporter::report)
    }

    /** Turn each FSM edge into call audio: switch the loop only when it changes, fire the edge's cue. */
    private fun driveTone(previous: CallState, next: CallState) {
        val plan = CallSoundPolicy.plan(previous, next)
        if (plan.loop != activeLoop) {
            activeLoop = plan.loop
            toneController.setLoop(plan.loop)
        }
        plan.cue?.let(toneController::playCue)
    }

    override fun onCleared() {
        settleOwedJoinEnds()
        initiateFlights.handOff()
        preview.release()
        ongoing.detach()
        toneController.release()
        telecomReporter.release()
        extensions.controllers.notifyCleared()
    }

    /** The 1-Hz timer runs exactly while media flows, so the count freezes at the final length. */
    private fun syncTicker() {
        if (callState.carriesMedia) startTickerIfNeeded() else stopTicker()
    }

    private fun startTickerIfNeeded() {
        if (tickerJob != null) return
        tickerJob = viewModelScope.launch {
            ticker.seconds.collect {
                elapsedSeconds += 1
                publish()
            }
        }
    }

    private fun stopTicker() {
        tickerJob?.cancel()
        tickerJob = null
    }

    /** Quality samples are collected while media flows; the last reading is cleared when it stops. */
    private fun syncQuality() {
        if (callState.carriesMedia) startQualityIfNeeded() else stopQuality()
    }

    private fun startQualityIfNeeded() {
        if (qualityJob != null) return
        qualityJob = viewModelScope.launch {
            qualitySampler.samples.collect { sample ->
                connectionQuality = ConnectionQuality.from(sample.level())
                analytics.onSample(sample)
                if (analytics.isLinkDegraded) extensions.controllers.notifyLinkDegraded(session())
                publish()
            }
        }
    }

    private fun stopQuality() {
        qualityJob?.cancel()
        qualityJob = null
        connectionQuality = null
    }

    private fun publish() {
        val peer = peers.indicators
        val roster = groupRoster
        val captures = peer.liveCaptures.map { it.copy(name = CallCapturerName.resolve(it.userId, roster, config.peerName)) }
        _state.value = CallPresenter.present(
            callState, config, media, elapsedSeconds, connectionQuality, waiting.state,
            peer.qualityDegraded, peer.screenCapture.isShown, peer.caption,
            peer.audioEnabled, peer.videoEnabled, videoAutoPaused, mediaEstablished,
            peerScreenSharing = peer.screenSharing, videoNotice = videoNotice, liveCaptures = captures,
            peerReconnecting = peer.isPeerReconnecting,
        ).withGroupTitle(groupTitle?.text(groupTitleWording.current())).copy(
            isOnHold = hold.isOnHold.value,
            isAwaitingPeerOffer = watchdogs.isAwaitingOffer,
            peerScreenCapturerName = CallCapturerName.resolve(peer.screenCapture.capturerId, roster, config.peerName),
            peerScreenCaptureKind = peer.screenCapture.shownKind,
            peerReconnectingName = peer.peerReconnection.reconnecting.firstOrNull()
                ?.let { CallCapturerName.resolve(it, roster, config.peerName) }.orEmpty(),
            participantNames = CallParticipantNames.of(roster, config.peerId, config.peerName),
        )
        syncPreview()
    }

    private companion object {
        const val INITIATE_TIMED_OUT = "call:initiate timed out"
        const val INITIATE_MALFORMED = "malformed call:initiate ack"
    }
}
