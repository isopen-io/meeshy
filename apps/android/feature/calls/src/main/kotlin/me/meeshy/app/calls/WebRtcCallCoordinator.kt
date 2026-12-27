package me.meeshy.app.calls

import android.content.Context
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.plus
import me.meeshy.sdk.call.CallCameraEvent
import me.meeshy.sdk.call.CallQualityStatsFeed
import me.meeshy.sdk.call.CallStatsCollector
import me.meeshy.sdk.call.WebRtcEngine
import me.meeshy.sdk.call.audioLevels
import me.meeshy.sdk.call.inboundAudioLevel
import me.meeshy.sdk.model.call.CallKeptConnectionLaw
import me.meeshy.sdk.model.call.CallLinkState
import me.meeshy.sdk.model.call.CallMediaTogglePayload
import me.meeshy.sdk.model.call.CallParticipantArrival
import me.meeshy.sdk.model.call.CallParticipantLeftPayload
import me.meeshy.sdk.model.call.CallPreviewIce
import me.meeshy.sdk.model.call.CallVideoFallback
import me.meeshy.sdk.model.call.SocketIceServer
import me.meeshy.sdk.model.call.ThermalState
import me.meeshy.sdk.model.phonecall.MeeshyCallRinging
import me.meeshy.sdk.model.call.WebRtcError
import me.meeshy.sdk.playback.CallHandoff
import me.meeshy.sdk.socket.CallSignalManager
import timber.log.Timber
import javax.inject.Inject

/**
 * App-side orchestration (NOT SDK) that binds the [WebRtcEngine] to the
 * [CallSignalManager] signaling for the lifetime of one call. It drives the P2P
 * offer/answer/ICE exchange so the media path actually establishes — the missing
 * link that left Android calls stuck on "Connecting…".
 *
 * The engine and the signaling are SDK building blocks (opaque, agnostic); the
 * *policy* lives here, per the SDK purity rule, split by concern: the SDP / ICE
 * conversation is the [CallNegotiator]'s, the reconciliation of ICE state with
 * the FSM and the server is the [CallIceStateMonitor]'s, the platform audio route
 * is the [CallAudioSession]'s. This class keeps the call's lifetime and the
 * public surface the [CallViewModel] drives. One instance per [CallViewModel];
 * the engine it uses is shared.
 */
class WebRtcCallCoordinator @Inject constructor(
    private val engine: WebRtcEngine,
    private val signals: CallSignalManager,
    @ApplicationContext appContext: Context,
    names: GroupCallNameSource,
    statsFeed: CallQualityStatsFeed = CallQualityStatsFeed(),
    private val handoff: CallHandoff? = null,
    private val dataProfile: CallDataProfileController? = null,
    private val videoHealth: CallVideoHealthImpl? = null,
    private val thermalMonitor: ThermalStateMonitor? = null,
) : CallReliabilityMedia, CallWarmPair {
    private val negotiator = CallNegotiator(engine, signals)
    private val iceMonitor = CallIceStateMonitor(engine, signals)
    private val statsCollector = CallStatsCollector(engine)
    /** Le focus audio est perdu ou rendu (appel GSM, alarme) : la mise en attente de l'appel s'en nourrit. */
    var onAudioFocusChanged: ((hasFocus: Boolean) -> Unit)? = null

    private val audio = CallAudioSession(appContext) { hasFocus ->
        interrupted = !hasFocus
        applyMicrophone()
        onAudioFocusChanged?.invoke(hasFocus)
    }

    private var userMuted = false
    private var interrupted = false

    private var callScope: CoroutineScope? = null

    /**
     * Le maillage d'un appel de groupe (#13740) : une connexion par membre AUTRE que le principal. Il ne prend un
     * signal ou une arrivée qu'une fois le groupe prouvé ; un duo ne le traverse jamais.
     */
    private val mesh = GroupCallMesh(
        factory = EngineGroupMeshPeerFactory(engine),
        names = names,
        primaryAudioLevels = { engine.peerHandle?.audioLevels() },
        isLocalMicMuted = { userMuted },
        isPrimaryReconnecting = { iceMonitor.stalled },
        primaryVideoCeiling = { engine.setGroupVideoCeiling(it) },
        sender = { callId, to, from, signal ->
            when (signal.kind) {
                GroupMeshSignalKind.Offer -> signals.emitOffer(callId, signal.sdp.orEmpty(), to = to, from = from, negotiationId = signal.negotiationId)
                GroupMeshSignalKind.Answer -> signals.emitAnswer(callId, signal.sdp.orEmpty(), to = to, from = from, negotiationId = signal.negotiationId)
                GroupMeshSignalKind.Candidate -> signals.emitIceCandidate(
                    callId = callId,
                    candidate = signal.candidate.orEmpty(),
                    sdpMLineIndex = signal.sdpMLineIndex ?: 0,
                    sdpMid = signal.sdpMid,
                    to = to,
                    from = from,
                    negotiationId = signal.negotiationId,
                )
            }
        },
    )

    /** L'échelle adaptative de ma caméra et la survie vidéo, propagée au maillage (#13767, #13752). */
    private val videoEncoding = CallVideoEncodingController(
        ticks = statsFeed.ticks,
        thermal = { thermalMonitor?.state?.value ?: appContext.callThermalState() },
        apply = { budget, frozen -> engine.setCameraVideoBudget(dataProfile?.capVideo(budget) ?: budget, frozen) },
        onSurvivalFloor = {
            mesh.setSurvivalFloor(it)
            videoHealth?.setAutoPaused(it)
        },
        isConnected = { survivalAdvances },
    )

    /** L'appel est en `Connected` (ni « Connexion… » ni « Reconnexion… ») : l'hôte, qui tient la FSM, le dit. */
    var isCallConnected: () -> Boolean = { true }

    /**
     * La survie vidéo ne lit que le lien d'un appel connecté, jamais celui d'un principal parti d'un groupe qui continue
     * (#21043, iOS `didCollectStats` : `.connected` et `!isGroupPrimaryVacated`).
     */
    internal val survivalAdvances: Boolean get() = isCallConnected() && !mesh.isPrimaryVacated

    init {
        negotiator.router = mesh::claims
    }

    /** L'appel vit désormais dans le groupe des présents (#19650) : le maillage y relit ses noms, le média continue. */
    fun moveToConversation(callId: String, conversationId: String) = mesh.moveToConversation(callId, conversationId)

    /** Ce que la scène d'un appel de groupe lit : registre, principal, vidéo de chaque membre du maillage. */
    val groupMesh: StateFlow<GroupCallMeshUi> get() = mesh.ui

    /** L'appel est prouvé réunir plus de deux personnes (le plafond de reconnexion quitte au lieu de raccrocher). */
    val isGroupCall: Boolean get() = mesh.isGroup

    /** L'appel vit dans une conversation de groupe, ou s'est prouvé groupe (#23611, iOS `isGroupConversation`). */
    val isKnownGroupConversation: Boolean get() = mesh.isKnownGroupConversation

    /** Le principal a quitté un groupe qui continue : sa connexion n'est plus surveillée, l'appel tient par le maillage. */
    var onPrimaryVacated: (() -> Unit)? = null

    private val dataChannel = CallDataChannelController(engine)

    /** Le pair a raccroché in-band (`bye`) : coupure immédiate, le `call:ended` qui suit est dédupliqué. */
    var onRemoteBye: ((reason: String?) -> Unit)? = null

    /** L'offre du pair est posée : l'appelé qui décrochait sans elle n'attend plus (borne de 30 s, libellé d'attente). */
    var onRemoteOfferApplied: (() -> Unit)?
        get() = negotiator.onRemoteOfferApplied
        set(value) { negotiator.onRemoteOfferApplied = value }

    /** `true` quand l'offre du pair attend déjà, retenue par le préchauffage de la sonnerie : le décroché n'a rien à attendre. */
    fun hasBufferedOffer(callId: String): Boolean = hasWarmPair(callId) && negotiator.hasBufferedOffer

    /** L'installation du pair a échoué (fabrique sans pair) : message précis, l'appel est abandonné. */
    var onSetupFailed: ((message: String) -> Unit)? = null

    /**
     * La caméra demandée n'a pas pu démarrer (accès refusé, aucune caméra) : l'appel continue en audio seul, le
     * pair doit l'apprendre comme une caméra coupée (iOS `continueAudioOnly`).
     */
    var onVideoUnavailable: ((CallVideoFallback) -> Unit)? = null

    /**
     * L'appareil est au palier critique : la vidéo ne peut plus continuer. L'hôte coupe la caméra, prévient le
     * pair et dit pourquoi ; l'appel continue en audio (iOS `shouldDisableVideo`).
     */
    var onThermalCritical: (() -> Unit)? = null

    /** Les entrées de sous-titres reçues du pair sur le canal de données. */
    val peerCaptions get() = dataChannel.captions

    /** The EGL context every [org.webrtc.SurfaceViewRenderer] must init with. */
    val eglBaseContext get() = engine.eglBase.eglBaseContext

    /** The local camera preview track (video calls only), for the self PiP. */
    val localVideoTrack get() = engine.localVideoTrack

    /** Avant le décroché : ma caméra pour MON aperçu, sans pair ; `true` si elle tourne (accès refusé ou aucune caméra ⇒ `false`). */
    fun startSelfPreview(): Boolean = engine.startSelfPreview() == null

    /** Ma caméra d'aperçu s'éteint avant le décroché. */
    fun stopSelfPreview() = engine.stopSelfPreview()

    /** The remote video track stream, for the full-screen remote renderer. */
    val remoteVideoTracks get() = engine.remoteVideoTracks

    /**
     * Callee, BEFORE the join: start keeping [callId]'s signals. The gateway relays the
     * caller's offer right after the join ACK, while the connection is still opening, and
     * the incoming flow replays nothing — without this hold the offer was lost and the
     * answered call stayed on « Connexion… » until the caller gave up.
     */
    fun holdIncomingSignals(scope: CoroutineScope, callId: String) {
        if (warmCallId == callId) return
        negotiator.hold(scope, callId)
    }

    /** L'appel dont le pair est ouvert depuis la SONNERIE ([warmIncoming]) et que le décroché n'a pas encore pris. */
    private var warmCallId: String? = null
    private var warmIceServers: List<SocketIceServer> = emptyList()

    /** `true` quand le pair de [callId] est déjà ouvert : le décroché le prend ([startIncoming]) au lieu d'en ouvrir un. */
    fun hasWarmPair(callId: String): Boolean = warmCallId == callId && callScope != null

    /**
     * Appelé, À LA SONNERIE (iOS `CallIncomingRing.startRingingPipeline`) : le pair est ouvert avec les serveurs reçus,
     * les signaux de l'appel sont gardés et l'offre du pair est RETENUE sans réponse. Ni caméra, ni route audio, ni focus,
     * et rien ne part : le décroché ([startIncoming]) active le pair et répond au même instant. `false` : le pair n'a
     * pas pu s'ouvrir (relais exigé et absent, fabrique sans pair) ; le décroché ouvrira le sien, comme avant.
     */
    override fun warmIncoming(
        scope: CoroutineScope,
        callId: String,
        servedIceServers: List<SocketIceServer>,
        peerId: String,
        selfId: String,
    ): Boolean {
        discardWarm()
        negotiator.beginRinging(callId, peerId, selfId)
        negotiator.hold(scope, callId)
        val iceServers = CallPreviewIce.orDefault(servedIceServers)
        try {
            engine.createWarmConnection(iceServers)
        } catch (error: WebRtcError) {
            Timber.w(error, "call %s: pair de sonnerie impossible, le décroché ouvrira le sien", callId)
            negotiator.release()
            return false
        }
        val cs = scope + SupervisorJob(scope.coroutineContext[Job])
        callScope = cs
        warmCallId = callId
        warmIceServers = iceServers
        negotiator.observe(cs)
        return true
    }

    /** Un jeu TURN frais est arrivé pendant la sonnerie (accusé du join) : le pair le prend, sans reconnexion. */
    override fun refreshWarmIceServers(iceServers: List<SocketIceServer>) {
        if (warmCallId == null || iceServers.isEmpty() || iceServers == warmIceServers) return
        if (engine.updateIceServers(iceServers)) warmIceServers = iceServers
    }

    /** La sonnerie finit sans décroché (refus, délai, autre appareil) : pair, collecte et signaux gardés sont libérés. */
    private fun discardWarm() {
        if (warmCallId == null) return
        warmCallId = null
        teardown()
        negotiator.release()
    }

    /** Caller: opens the connection now; the SDP offer is sent on [onParticipantJoined]. */
    fun startOutgoing(
        scope: CoroutineScope,
        callId: String,
        iceServers: List<SocketIceServer>,
        peerId: String,
        selfId: String,
        isVideo: Boolean,
        onMediaConnected: () -> Unit,
        onMediaStalled: () -> Unit = {},
        speakerOn: Boolean = isVideo,
        conversationId: String = "",
        isGroupConversation: Boolean = false,
    ) = begin(
        scope, callId, iceServers, peerId, selfId, isVideo, isCaller = true,
        onMediaConnected, onMediaStalled, speakerOn, conversationId, isGroupConversation,
    )

    /**
     * Callee: opens the connection now; the remote offer arrives via the incoming signals. Un pair déjà ouvert à la
     * sonnerie ([warmIncoming]) est PRIS à la place : pistes attachées, offre retenue répondue, sans second aller-retour.
     */
    fun startIncoming(
        scope: CoroutineScope,
        callId: String,
        iceServers: List<SocketIceServer>,
        peerId: String,
        selfId: String,
        isVideo: Boolean,
        onMediaConnected: () -> Unit,
        onMediaStalled: () -> Unit = {},
        speakerOn: Boolean = isVideo,
        conversationId: String = "",
        isGroupConversation: Boolean = false,
    ) {
        if (hasWarmPair(callId)) {
            return commitWarm(
                callId, iceServers, peerId, selfId, isVideo, onMediaConnected, onMediaStalled, speakerOn,
                conversationId, isGroupConversation,
            )
        }
        begin(
            scope, callId, iceServers, peerId, selfId, isVideo, isCaller = false,
            onMediaConnected, onMediaStalled, speakerOn, conversationId, isGroupConversation,
        )
    }

    /** Le décroché prend le pair de sonnerie : l'appel commence ici, l'offre retenue est répondue dans la foulée. */
    private fun commitWarm(
        callId: String,
        servedIceServers: List<SocketIceServer>,
        peerId: String,
        selfId: String,
        isVideo: Boolean,
        onMediaConnected: () -> Unit,
        onMediaStalled: () -> Unit,
        speakerOn: Boolean,
        conversationId: String,
        isGroupConversation: Boolean,
    ) {
        val cs = callScope ?: return
        val iceServers = CallPreviewIce.orDefault(servedIceServers)
        CallPreviewIce.turnFault(iceServers)?.let { Timber.w("call %s: %s", callId, it) }
        if (iceServers != warmIceServers) engine.updateIceServers(iceServers)
        warmCallId = null
        MeeshyCallRinging.set(false)
        handoff?.onCallStarted()
        iceMonitor.begin(callId, selfId, onMediaConnected = {
            videoEncoding.mediaConnected()
            onMediaConnected()
        }, onMediaStalled = onMediaStalled)
        audio.route(speakerOn = speakerOn, isVideo = isVideo)
        val videoUnavailable = engine.commitWarmConnection(enableVideo = isVideo)
        // Comme [begin] : un micro coupé avant que la piste existe est dit au pair dès que l'appel la pose.
        if (userMuted) signals.emitToggleAudio(callId, enabled = false)
        activate(
            cs, callId, iceServers, peerId, selfId, isVideo, isCaller = false, conversationId, isGroupConversation,
            videoUnavailable, observesSignals = false,
        )
        negotiator.answerHeldSignals()
    }

    private fun begin(
        scope: CoroutineScope,
        callId: String,
        servedIceServers: List<SocketIceServer>,
        peerId: String,
        selfId: String,
        isVideo: Boolean,
        isCaller: Boolean,
        onMediaConnected: () -> Unit,
        onMediaStalled: () -> Unit,
        speakerOn: Boolean,
        conversationId: String,
        isGroupConversation: Boolean,
    ) {
        val iceServers = CallPreviewIce.orDefault(servedIceServers)
        CallPreviewIce.turnFault(iceServers)?.let { Timber.w("call %s: %s", callId, it) }
        val mutedBeforeTrack = userMuted
        teardown()
        handoff?.onCallStarted()
        userMuted = mutedBeforeTrack
        negotiator.begin(callId, peerId, selfId, isCaller)
        iceMonitor.begin(callId, selfId, onMediaConnected = {
            videoEncoding.mediaConnected()
            onMediaConnected()
        }, onMediaStalled = onMediaStalled)
        val cs = scope + SupervisorJob(scope.coroutineContext[Job])
        callScope = cs
        // Parity iOS `CallManager` (`isSpeaker = isVideo`): a video call defaults to
        // the loudspeaker (the phone is held away from the ear), an audio call to
        // the earpiece — but the CALLER'S current intent wins over that default when
        // it is already known (e.g. the user toggled the speaker button while
        // `accept()` was still awaiting the join ACK, before this ran).
        audio.route(speakerOn = speakerOn, isVideo = isVideo)
        val videoUnavailable = try {
            engine.createConnection(iceServers, enableVideo = isVideo)
        } catch (error: WebRtcError) {
            end()
            onSetupFailed?.invoke(error.message ?: "WebRTC setup failed")
            return
        }
        if (mutedBeforeTrack) signals.emitToggleAudio(callId, enabled = false)
        activate(
            cs, callId, iceServers, peerId, selfId, isVideo, isCaller, conversationId, isGroupConversation,
            videoUnavailable, observesSignals = true,
        )
    }

    /** Ce qu'un appel démarre une fois son pair ouvert : micro, maillage, profil de données, encodage, signaux, ICE. */
    private fun activate(
        cs: CoroutineScope,
        callId: String,
        iceServers: List<SocketIceServer>,
        peerId: String,
        selfId: String,
        isVideo: Boolean,
        isCaller: Boolean,
        conversationId: String,
        isGroupConversation: Boolean,
        videoUnavailable: Boolean,
        observesSignals: Boolean,
    ) {
        applyMicrophone()
        val sendsVideo = isVideo && !videoUnavailable
        mesh.bind(cs, callId, selfId, isOutgoing = isCaller, primaryUserId = peerId, iceServers = iceServers,
            sendsAudio = !userMuted && !interrupted, sendsVideo = sendsVideo, conversationId = conversationId,
            isGroupConversation = isGroupConversation)
        dataProfile?.let {
            it.onChanged = videoEncoding::reapply
            it.begin(cs)
        }
        videoEncoding.begin(cs, wantsVideo = sendsVideo)
        watchThermal(cs)
        videoEncoding.reapply()
        if (observesSignals) negotiator.observe(cs)
        iceMonitor.observe(cs, restartIce = ::restartIceAndRenegotiate)
        dataChannel.observe(cs) { reason ->
            if (mesh.primaryDidLeave()) vacatePrimary() else onRemoteBye?.invoke(reason)
        }
        if (videoUnavailable) onVideoUnavailable?.invoke(engine.videoFallback ?: CallVideoFallback.NoCamera)
    }

    private fun watchThermal(scope: CoroutineScope) {
        val monitor = thermalMonitor ?: return
        monitor.start()
        scope.launch {
            monitor.state.collect { state ->
                videoHealth?.setThermal(state)
                if (state == ThermalState.CRITICAL) onThermalCritical?.invoke()
            }
        }
    }

    /** Raccroche in-band : le pair passe à Ended immédiatement. `false` si le canal n'est pas ouvert. */
    fun sendHangupBye(reason: String? = null): Boolean = dataChannel.sendHangupBye(reason)

    /** Rafraîchissement TURN en cours d'appel : appliqué par `setConfiguration`, sans reconnexion. */
    fun updateIceServers(iceServers: List<SocketIceServer>): Boolean {
        mesh.updateIceServers(iceServers)
        return engine.updateIceServers(iceServers)
    }

    /**
     * Ce que la rejointe du retour de socket déclare (`mediaConnectionKept`, #26279) : la connexion de l'appel (tant
     * que le principal tient son siège) et chaque lien du maillage ne sont ni fermés ni en échec.
     */
    val holdsConnection: Boolean
        get() {
            if (callScope == null) return false
            val primary = listOfNotNull(primaryLinkState.takeUnless { mesh.isPrimaryVacated })
            return CallKeptConnectionLaw.declares(primary + mesh.linkStates)
        }

    private val primaryLinkState: CallLinkState get() = engine.peerConnectionState.value.asLinkState()

    /** L'offre retenue au pair principal revenu qui tient sa connexion, jusqu'à l'échéance d'une relance ICE. */
    private var keptPrimaryFallback: Job? = null

    /**
     * Caller only: the peer joined the room → create and send the SDP offer. Un pair qui déclare tenir sa connexion
     * ([mediaConnectionKept]), sur un lien qui tient, n'est pas renégocié tant que le média revient à temps (#26279).
     *
     * Deux questions, deux réponses : le principal GARDE son siège dès qu'un échange a établi la connexion de
     * l'appel — l'offre de relance ICE posée pendant la coupure est justement ce qui la fait « se chercher » ; il
     * n'est ÉPARGNÉ d'offre que si aucune des miennes n'attend sa réponse, sinon il la reçoit sur la même connexion.
     */
    fun onParticipantJoined(joinerId: String? = null, mediaConnectionKept: Boolean = false) {
        val cs = callScope ?: return
        // Un membre d'un appel de groupe autre que le principal : le maillage lui offre, la connexion de l'appel
        // ne change ni de destinataire ni d'offre.
        val wasVacated = mesh.isPrimaryVacated
        val keepsSeat = CallKeptConnectionLaw.spares(mediaConnectionKept, negotiator.hasExchanged, primaryLinkState)
        if (mesh.claimsArrival(joinerId, mediaConnectionKept, primaryKept = keepsSeat)) {
            if (!wasVacated && mesh.isPrimaryVacated) vacatePrimary()
            return
        }
        keptPrimaryFallback?.cancel()
        if (CallKeptConnectionLaw.spares(mediaConnectionKept, negotiator.holdsExchange, primaryLinkState)) {
            keptPrimaryFallback = cs.launch {
                delay(CallKeptConnectionLaw.FALLBACK_DELAY_MS)
                if (CallKeptConnectionLaw.fallsBack(primaryLinkState)) negotiator.restartIce(cs)
            }
            return
        }
        negotiator.onParticipantJoined(cs, joinerId)
    }

    /** Le nom, l'avatar et les médias d'un arrivant (`call:participant-joined`, charge complète). */
    fun onParticipantArrival(arrival: CallParticipantArrival) = mesh.onArrivalDetails(arrival.callId, arrival.arrival)

    /** `call:participant-left` : un membre du maillage s'en va, ou le principal laisse son siège à un groupe qui continue. */
    fun onParticipantLeft(left: CallParticipantLeftPayload) {
        val wasVacated = mesh.isPrimaryVacated
        mesh.onParticipantLeft(left.callId, left.userId)
        if (!wasVacated && mesh.isPrimaryVacated) vacatePrimary()
    }

    /** `true` quand la bascule vient d'un membre du maillage : les indicateurs du principal ne la lisent pas. */
    fun routesGroupMediaToggle(toggle: CallMediaTogglePayload): Boolean =
        mesh.onMediaToggled(toggle.callId, toggle.userId, toggle.mediaType, toggle.enabled)

    private fun vacatePrimary() {
        keptPrimaryFallback?.cancel()
        iceMonitor.end()
        videoEncoding.releaseSurvival()
        onPrimaryVacated?.invoke()
    }

    fun setMuted(muted: Boolean) {
        userMuted = muted
        applyMicrophone()
    }

    /** Le micro porte la voix sauf si l'utilisateur l'a coupé ou si une interruption (GSM, alarme) tient le focus. */
    private fun applyMicrophone() {
        val sends = !userMuted && !interrupted
        engine.setAudioEnabled(sends)
        mesh.setSendsAudio(sends)
    }

    /** Écoute la vie du capteur d'appel (retiré, en erreur, gelé, première image) dans [scope] ; [onEvent] y est rappelé. */
    fun watchCamera(scope: CoroutineScope, onEvent: (CallCameraEvent) -> Unit) {
        scope.launch { engine.cameraEvents.collect(onEvent) }
    }

    /** La caméra de l'appel est-elle libre de nouveau ? La reprise après une perte l'attend (iOS : fin d'interruption). */
    fun cameraAvailability(): Flow<Boolean> = engine.cameraAvailability()

    /** Relance le capteur après une perte et rend sa vidéo aux pairs ; `false` quand il refuse (l'appel reste en audio). */
    fun resumeCamera(): Boolean {
        if (!engine.resumeCamera()) return false
        mesh.setSendsVideo(true)
        videoEncoding.setUserWantsVideo(true)
        return true
    }

    fun setCameraEnabled(enabled: Boolean) {
        engine.setVideoEnabled(enabled)
        mesh.setSendsVideo(enabled)
        videoEncoding.setUserWantsVideo(enabled)
    }

    /**
     * Audio vers vidéo en plein appel (iOS `upgradeToVideo`) : la caméra est acquise, sa piste prend l'émetteur vidéo
     * et le négociateur émet l'offre, sans couper l'audio. `null` : fait ; sinon pourquoi l'appel reste en audio.
     */
    fun upgradeToVideo(): CallVideoFallback? {
        val failure = engine.upgradeToVideo()
        if (failure != null) return failure
        mesh.setSendsVideo(true)
        videoEncoding.setUserWantsVideo(true)
        return null
    }

    /** Vidéo vers audio (iOS `downgradeFromVideo`) : la caméra est libérée (voyant éteint) et le pair renégocie. */
    fun downgradeFromVideo() {
        engine.downgradeFromVideo()
        mesh.setSendsVideo(false)
        videoEncoding.setUserWantsVideo(false)
    }

    /** Le zoom de ma caméra (pincement, objectifs, retour à 1×). */
    val cameraZoom get() = engine.cameraZoom

    /** Caméra avant ⇄ arrière : local, jamais signalé au pair ; [onSwitched] dit la face active, `null` si rien n'a basculé. */
    fun switchCamera(onSwitched: (isFront: Boolean?) -> Unit) = engine.switchCamera(onSwitched)

    /** Speaker/earpiece toggle — local audio routing only, never signalled to the peer. */
    fun setSpeakerEnabled(enabled: Boolean) = audio.setSpeaker(enabled)

    /** Le niveau sonore reçu du pair de l'appel (0…1) : le maillage et l'avatar caméra coupée du duo le relèvent (G4.2). */
    suspend fun peerAudioLevel(): Double? = engine.peerHandle?.inboundAudioLevel()

    /**
     * L'aperçu avant décroché devient audible (ou se tait) : la route s'ouvre sur le haut-parleur,
     * et ne se rend que si l'appel lui-même n'a pas encore pris l'audio (au décroché, [begin] la reprend).
     */
    fun routePreviewAudio(audible: Boolean, isVideo: Boolean) {
        val callOpen = callScope != null && warmCallId == null
        if (audible) {
            if (!callOpen) MeeshyCallRinging.set(true)
            audio.route(speakerOn = true, isVideo = isVideo)
            return
        }
        if (!callOpen) {
            MeeshyCallRinging.set(false)
            audio.restore()
        }
    }

    fun end() {
        teardown()
        negotiator.release()
    }

    private fun teardown() {
        // Décroché (`begin` passe par ici) ou fin : l'appel ne sonne plus — « en appel » redevient vrai (#18753).
        MeeshyCallRinging.set(false)
        warmCallId = null
        thermalMonitor?.stop()
        videoHealth?.reset()
        videoEncoding.end()
        dataProfile?.end()
        mesh.teardown()
        callScope?.cancel()
        callScope = null
        interrupted = false
        userMuted = false
        engine.close()
        iceMonitor.end()
        audio.restore()
        handoff?.onCallEnded()
    }

    /**
     * Le budget d'une tentative de reconnexion a expiré (escalade du VM) :
     * force un restart ICE frais — couvre le pair resté DISCONNECTED après la
     * relance de l'échéance (le moniteur n'en relance pas d'autre pendant un
     * cycle ouvert) et l'offre de restart perdue en route. Inerte hors stall.
     */
    fun retryIceRestart() {
        if (!iceMonitor.stalled) return
        restartIceAndRenegotiate()
    }

    /**
     * Des identifiants TURN frais viennent d'être posés sur un appel établi (#13773, iOS `restartIceOnLiveCall`) :
     * `setConfiguration` ne touche pas les allocations déjà faites, qui garderaient les anciens identifiants jusqu'à
     * leur expiration. Une relance ICE discrète re-collecte les relais ; la paire en service porte le média jusqu'à
     * l'élection d'une nouvelle, l'appel ne passe pas par « Reconnexion… ». Inerte sans appel, et quand le principal
     * a laissé son siège : il n'y a plus personne au bout de la connexion de l'appel (les liens du maillage ont déjà
     * reçu le jeu, iOS `handleIceServersRefreshed`).
     */
    fun restartIceOnFreshCredentials() {
        if (callScope == null || mesh.isPrimaryVacated) return
        restartIceAndRenegotiate()
    }

    private fun restartIceAndRenegotiate() = negotiator.restartIce(callScope)

    override val peerConnected: Boolean get() = iceMonitor.isPeerConnected

    override val awaitingRemoteOffer: Boolean get() = callScope == null || negotiator.awaitingRemoteOffer

    override suspend fun packetCounts(): CallPacketCounts? =
        statsCollector.collect()?.let { CallPacketCounts(it.inboundPacketsReceived, it.outboundPacketsSent) }

    override fun beginReconnectCycle() = iceMonitor.beginExternalCycle()

    override fun catchUpConnected() = iceMonitor.catchUpConnected()

    override fun restartIceNow() {
        if (callScope == null || mesh.isPrimaryVacated) return
        restartIceAndRenegotiate()
    }
}
