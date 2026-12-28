package me.meeshy.sdk.socket

import me.meeshy.sdk.model.socket.SocketEventNames
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import me.meeshy.sdk.model.call.CallCaptureKind
import me.meeshy.sdk.model.call.CallEndEmission
import me.meeshy.sdk.model.call.CallEndedSignal
import me.meeshy.sdk.model.call.CallErrorSignal
import me.meeshy.sdk.model.call.CallEvent
import me.meeshy.sdk.model.call.CallInitiateAckParser
import me.meeshy.sdk.model.call.CallInitiateResult
import me.meeshy.sdk.model.call.CallJoinAckParser
import me.meeshy.sdk.model.call.CallJoinResult
import me.meeshy.sdk.model.call.CallMediaTogglePayload
import me.meeshy.sdk.model.call.CallParticipantArrival
import me.meeshy.sdk.model.call.CallParticipantLeftPayload
import me.meeshy.sdk.model.call.CallPeerReconnectedPayload
import me.meeshy.sdk.model.call.CallPeerReconnectingPayload
import me.meeshy.sdk.model.call.CallQualityAlertPayload
import me.meeshy.sdk.model.call.CallQualityReport
import me.meeshy.sdk.model.call.CallScreenCaptureAlertPayload
import me.meeshy.sdk.model.call.CallTranslatedSegmentPayload
import me.meeshy.sdk.model.call.CallSignalEnvelope
import me.meeshy.sdk.model.call.CallSignalMapper
import me.meeshy.sdk.model.call.DeclinedCallMemory
import me.meeshy.sdk.model.call.IceServersRefreshedPayload
import me.meeshy.sdk.model.call.WaitingCall
import me.meeshy.sdk.session.AccountFence
import me.meeshy.sdk.session.AccountTicket
import org.json.JSONObject
import javax.inject.Provider
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.coroutines.resume

/**
 * Subscribes to the call-domain Socket.IO events (ARCHITECTURE.md §3) and mirrors
 * the iOS `MessageSocketManager` call listen/emit tables.
 *
 * **Inbound.** [attach] registers a listener for every `call:*` frame the gateway
 * raises and routes each one through the pure [CallSignalMapper] into the FSM
 * vocabulary; the mapped [CallEvent] is republished on the hot [events] flow that
 * a `CallViewModel` folds. A frame the mapper deems inert (ICE candidates,
 * renegotiation offers, media-toggles) or malformed yields no emission — the
 * manager never decides *which* event a frame is, that decision lives once in the
 * mapper.
 *
 * **Outbound.** The fire-and-forget call-lifecycle emits (`join`/`leave`/`end`/
 * `toggle-audio`/`toggle-video`/`signal`) mirror the iOS payload keys exactly so a
 * rename can never silently break the gateway handler. The ACK-based `call:initiate`
 * mints the real `callId`; the WebRTC-plumbing emits (`request-ice-servers`/
 * `heartbeat`/`quality-report`/`reconnecting`/`reconnected`) drive the gateway's
 * liveness, TURN-refresh, quality-persistence, and reconnect bookkeeping.
 *
 * [events] is a hot [SharedFlow]; late subscribers miss prior events (no replay),
 * matching [MessageSocketManager]/[SocialSocketManager].
 */
@Singleton
class CallSignalManager internal constructor(
    private val socketManager: SocketManager,
    private val social: CallSocialSignalManager,
    private val ticket: () -> AccountTicket?,
) {
    /** Le ticket du compte est pris À LA RÉCEPTION de chaque trame (#13588), comme la voie série des autres routes. */
    @Inject
    constructor(
        socketManager: SocketManager,
        social: CallSocialSignalManager,
        fence: Provider<AccountFence>,
    ) : this(socketManager, social, { fence.get().ticket() })

    constructor(socketManager: SocketManager, social: CallSocialSignalManager) : this(socketManager, social, { null })

    private fun arrivalTicket(): AccountTicket? = runCatching(ticket).getOrNull()

    /** Les appels refusés : une relecture `call:check-active` d'un d'entre eux ne resonne pas (#25299). */
    private val declined = DeclinedCallMemory()

    /**
     * Retient un refus au moment où l'utilisateur le prononce — même socket FROIDE, où le `call:end` part plus tard :
     * la relecture des appels en cours arrive avant lui.
     */
    fun noteDeclined(callId: String) = declined.remember(callId)

    /**
     * La push `call_cancel` « refusé ailleurs » (#25581), remise sur [endedCalls] : la sonnerie que l'app tient encore
     * (socket montée hors de la room de l'appel) s'éteint en refus au lieu d'expirer en manqué, et une relecture
     * `call:check-active` ne la relance pas.
     */
    fun noteDeclinedElsewhere(callId: String) {
        noteDeclined(callId)
        _endedCalls.emitArrived(CallEndedSignal(callId, CallEvent.Reject, declinedElsewhere = true))
    }

    private val _events = SocketInboundRoute.subject<CallEvent>()
    val events: SharedFlow<CallEvent> = _events.exposed()

    /**
     * The **identity** of each inbound `call:initiated` offer, alongside the
     * FSM-facing [events]. [events] emits an identity-less [CallEvent.ReceiveIncoming];
     * this parallel stream carries the caller + media so a *second* incoming call
     * arriving while a call is already active can be surfaced as a call-waiting
     * banner (and rejected / answered by its own id). Hot, no replay — like [events].
     */
    private val _incomingOffers = SocketInboundRoute.subject<WaitingCall>()
    val incomingOffers: SharedFlow<WaitingCall> = _incomingOffers.exposed()

    /**
     * The **identity-carrying** decode of each inbound teardown frame
     * (`call:ended` / `call:missed` / `call:force-leave`, and the `call:already-answered`
     * cession flagged [CallEndedSignal.answeredElsewhere]): the ended call's id plus the
     * [CallEvent] the FSM reduces iff that id is the *active* call's. This is the **sole**
     * teardown path — [events] deliberately omits these frames (they route to `null` in
     * [CallSignalMapper.map]) so a teardown is never folded blindly.
     *
     * The gateway fans a `call:ended` out to every member USER room, so a busy
     * user receives the *waiting* call's teardown too; keeping the id here lets the
     * consumer gate the active-call FSM teardown on identity (only the active call's
     * own end reduces it) and merely dismiss the banner when the waiting call ends.
     * Hot, no replay — like [events].
     */
    private val _endedCalls = SocketInboundRoute.subject<CallEndedSignal>()
    val endedCalls: SharedFlow<CallEndedSignal> = _endedCalls.exposed()

    /**
     * The **data-carrying** decode of each inbound `call:signal` frame — the full
     * SDP offer/answer or ICE candidate the WebRTC engine consumes. [events]
     * deliberately keeps only the FSM marker ([CallEvent.RemoteAnswer] for an
     * answer; offers/candidates are inert to the FSM), discarding the payload; this
     * parallel stream carries it so the app-side WebRTC coordinator can apply
     * remote descriptions and add candidates. Hot, no replay — like [events].
     */
    private val _incomingSignals = SocketInboundRoute.subject<CallSignalEnvelope>()
    val incomingSignals: SharedFlow<CallSignalEnvelope> = _incomingSignals.exposed()

    /**
     * Les `call:error` décodés, avec l'appel qu'ils visent. Ils ne passent PAS par [events] : leur sort dépend de
     * l'appel en cours (un refus de rafraîchissement TURN ne termine jamais l'appel — `CallErrorDisposition`).
     */
    private val _callErrors = SocketInboundRoute.subject<CallErrorSignal>()
    val callErrors: SharedFlow<CallErrorSignal> = _callErrors.exposed()

    /**
     * `true` while the signalling socket is connected, one value per edge. The gateway takes a dropped socket
     * out of the call room and forgets its media: a call rejoins on each return (#13765, iOS `didReconnect`).
     */
    val socketConnected: Flow<Boolean> =
        socketManager.connectionState.map { it == SocketConnectionState.CONNECTED }.distinctUntilChanged()

    /**
     * Fresh STUN/TURN servers pushed by the gateway in reply to [emitRequestIceServers]: the call they answer,
     * the set, and its lifetime (`ttl`), which re-arms the next refresh of a long call (#13773). Hot, no replay.
     */
    private val _iceServersRefreshed = SocketInboundRoute.subject<IceServersRefreshedPayload>()
    val iceServersRefreshed: SharedFlow<IceServersRefreshedPayload> = _iceServersRefreshed.exposed()

    /**
     * A participant left the room WITHOUT ending the call (`call:participant-left`
     * — group calls; a 1:1 teardown rides [endedCalls] instead). Inert to the
     * FSM-facing [events]; the consumer prunes the leaver's media by identity.
     * Hot, no replay — like [events]. (Audit appels 2026-07-11 #5.)
     */
    /**
     * Who joined the room, named (`call:participant-joined`, participant nested) — a group call admits the
     * arrival to its roster. [events] keeps only the joiner's id for the FSM. Hot, no replay.
     */
    private val _participantArrivals = SocketInboundRoute.subject<CallParticipantArrival>()
    val participantArrivals: SharedFlow<CallParticipantArrival> = _participantArrivals.exposed()

    /** La requête accessoire récente à laquelle ce `call:error` répond (fenêtre de [CallAccessoryRequestLedger]), sinon `false`. */
    fun accessoryRequestAnswered(error: CallErrorSignal): Boolean =
        social.accessoryRequests.requestAnsweredBy(error.callId) != null

    private val _participantLeft = SocketInboundRoute.subject<CallParticipantLeftPayload>()
    val participantLeft: SharedFlow<CallParticipantLeftPayload> = _participantLeft.exposed()

    /**
     * #25359 — another participant lost their network and is trying to come back (`call:peer-reconnecting`, relayed
     * since #24471). Inert to the FSM-facing [events]. A gateway older than #24471 never emits it: nothing changes.
     * Hot, no replay.
     */
    private val _peerReconnecting = SocketInboundRoute.subject<CallPeerReconnectingPayload>()
    val peerReconnecting: SharedFlow<CallPeerReconnectingPayload> = _peerReconnecting.exposed()

    /** #25359 — the end of [peerReconnecting] (`call:peer-reconnected`): the peer is back. Hot, no replay. */
    private val _peerReconnected = SocketInboundRoute.subject<CallPeerReconnectedPayload>()
    val peerReconnected: SharedFlow<CallPeerReconnectedPayload> = _peerReconnected.exposed()

    /**
     * The gateway flagging the REMOTE peer's sustained bad network
     * (`call:quality-alert`). Drives the transient "your contact's connection is
     * unstable" indicator — iOS `isRemoteQualityDegraded` parity. Hot, no replay.
     */
    private val _qualityAlerts = SocketInboundRoute.subject<CallQualityAlertPayload>()
    val qualityAlerts: SharedFlow<CallQualityAlertPayload> = _qualityAlerts.exposed()

    /**
     * The remote peer started/stopped capturing the call screen
     * (`call:screen-capture-alert`). Drives the privacy warning banner — iOS
     * `isRemoteScreenCapturing` parity. Hot, no replay.
     */
    private val _screenCaptureAlerts = SocketInboundRoute.subject<CallScreenCaptureAlertPayload>()
    val screenCaptureAlerts: SharedFlow<CallScreenCaptureAlertPayload> = _screenCaptureAlerts.exposed()

    /**
     * Live caption segments from the remote speaker (`call:translated-segment`),
     * translated server-side when available (`translatedText == null` → display
     * the original `text`). Dense during speech — buffered like [incomingSignals].
     * Hot, no replay.
     */
    private val _translatedSegments = SocketInboundRoute.subject<CallTranslatedSegmentPayload>()
    val translatedSegments: SharedFlow<CallTranslatedSegmentPayload> = _translatedSegments.exposed()

    /**
     * The remote peer muted/unmuted the mic or turned the camera off/on
     * (`call:media-toggled`). Inert to the FSM; feeds the "peer is muted /
     * camera off" indicators — iOS `isRemoteAudioEnabled`/`isRemoteVideoEnabled`
     * parity. Hot, no replay.
     */
    private val _mediaToggles = SocketInboundRoute.subject<CallMediaTogglePayload>()
    val mediaToggles: SharedFlow<CallMediaTogglePayload> = _mediaToggles.exposed()

    fun attach() {
        INBOUND_EVENTS.forEach(::listen)
        social.attach()
    }

    // --- Outbound emit table (parity with iOS MessageSocketManager) ---

    /**
     * Places an outgoing call: emits `call:initiate` and awaits the gateway ACK
     * that mints the real [me.meeshy.sdk.model.call.CallInitiateAck] — the
     * MongoDB `callId` every subsequent outbound emit is keyed by, plus the
     * per-user ICE servers WebRTC must be configured with before any SDP offer.
     * Parity with the iOS `emitCallInitiate(conversationId:isVideo:)`.
     *
     * The wire outcome is decided once by the pure [CallInitiateAckParser]; this
     * method only owns the transport (payload keys + the ACK timeout). No ACK
     * within [INITIATE_ACK_TIMEOUT_MS] — or an ACK whose first argument is not a
     * JSON object — yields [CallInitiateResult.Timeout].
     */
    suspend fun emitInitiate(conversationId: String, isVideo: Boolean): CallInitiateResult {
        if (!awaitSocketConnected()) return CallInitiateResult.Timeout
        val payload = JSONObject()
            .put("conversationId", conversationId)
            .put("type", if (isVideo) "video" else "audio")
        val raw = withTimeoutOrNull(INITIATE_ACK_TIMEOUT_MS) {
            suspendCancellableCoroutine { continuation ->
                socketManager.emit(SocketEventNames.CALL_INITIATE, payload) { args ->
                    if (continuation.isActive) {
                        continuation.resume((args.firstOrNull() as? JSONObject)?.toString())
                    }
                }
            }
        }
        return raw?.let(CallInitiateAckParser::parse) ?: CallInitiateResult.Timeout
    }

    /**
     * iOS `emitCallForceLeave` : `call:force-leave` par conversation, sans `callId`. La passerelle clôt toute ligne où
     * ce compte est resté participant (crash, kill de l'app), sinon `call:initiate` répond `CALL_ALREADY_ACTIVE`.
     * Idempotent : sans zombie, rien ne change.
     */
    fun emitForceLeave(conversationId: String) =
        socketManager.emit(SocketEventNames.CALL_FORCE_LEAVE, JSONObject().put("conversationId", conversationId))

    /**
     * Pré-vol d'un nouvel appel (iOS `CallOutgoingDial`) : [emitForceLeave], puis [FORCE_LEAVE_SETTLE_MS] pour laisser la
     * passerelle valider le nettoyage avant `call:initiate`. La socket n'est PAS attendue ici : `call:initiate` l'attend
     * déjà ([CONNECT_WAIT_MS]), et une seconde attente doublerait l'échec rapide d'un appel hors ligne. Socket coupée, socket.io
     * met l'émission en tampon et la vide à la reconnexion, avant `call:initiate` ; sans socket, elle se perd comme sur iOS.
     */
    suspend fun clearStaleLines(conversationId: String) {
        emitForceLeave(conversationId)
        delay(FORCE_LEAVE_SETTLE_MS)
    }

    /**
     * Join the call room and AWAIT the gateway ACK (parity with iOS
     * `emitCallJoinWithAck`). The ACK confirms room membership — so the follow-up
     * media setup is not rejected `NOT_A_PARTICIPANT` ("Not in call room") — and it
     * carries the callee's per-user ICE servers, sparing a racing
     * `call:request-ice-servers` round-trip that the not-yet-joined room rejects.
     * No ACK within [JOIN_ACK_TIMEOUT_MS] yields [CallJoinResult.Failure].
     *
     * [mediaConnectionKept] (#19792) is set by the SOCKET-RETURN rejoin alone, when this device still holds its media
     * connection: the peer then leaves it to the ICE restart instead of rebuilding. Additive: an older gateway
     * drops the key (non-strict schema), an older peer ignores it (#9223).
     *
     * [takeOver] (#26715) is set by a join born of a gesture on an ongoing call (« Join » from the list or the
     * thread): only then does the gateway move the call away from another device of this account. Never set by
     * the ring, a pickup, a socket return or the launch resume. Additive too: an older gateway drops it.
     */
    suspend fun emitJoinAwaitingAck(
        callId: String,
        mediaConnectionKept: Boolean = false,
        takeOver: Boolean = false,
    ): CallJoinResult =
        joinAwaitingAck(callId, JOIN_ACK_TIMEOUT_MS, mediaConnectionKept = mediaConnectionKept, takeOver = takeOver)

    /**
     * Le `call:join` de la SONNERIE (iOS `emitCallJoinWithAckDetailed`, 6 s) : accusé plus patient que
     * [emitJoinAwaitingAck] — la passerelle ne rend l'accusé qu'après sa transaction et la génération TURN ; 5 s
     * déclaraient « perdu » un join lent mais réussi, et l'essai de trop mangeait la sonnerie. Il porte le marqueur
     * ADDITIF `onRing: true` (#24453) : la passerelle ne compte pas cette jointure pour un décroché, et une fin sans
     * raison de l'appelé qui sonne reste « manquée ». Une passerelle plus ancienne jette la clé (schéma non strict) et
     * le prend comme tout `call:join` (#9223). Le décroché la lève par un join SANS marqueur ([emitJoin]).
     */
    suspend fun emitRingJoinAwaitingAck(callId: String): CallJoinResult =
        joinAwaitingAck(callId, RING_JOIN_ACK_TIMEOUT_MS, onRing = true)

    private suspend fun joinAwaitingAck(
        callId: String,
        ackTimeoutMs: Long,
        onRing: Boolean = false,
        mediaConnectionKept: Boolean = false,
        takeOver: Boolean = false,
    ): CallJoinResult {
        if (!awaitSocketConnected()) return CallJoinResult.Failure(SOCKET_OFFLINE)
        val payload = JSONObject().put("callId", callId).apply {
            if (onRing) put("onRing", true)
            if (mediaConnectionKept) put("mediaConnectionKept", true)
            if (takeOver) put("takeOver", true)
        }
        val raw = withTimeoutOrNull(ackTimeoutMs) {
            suspendCancellableCoroutine { continuation ->
                socketManager.emit(SocketEventNames.CALL_JOIN, payload) { args ->
                    if (continuation.isActive) {
                        continuation.resume((args.firstOrNull() as? JSONObject)?.toString())
                    }
                }
            }
        }
        return CallJoinAckParser.parse(raw)
    }

    /**
     * Attente BORNÉE de la connexion socket avant un emit à ACK. Le trou du
     * décroché à froid : l'utilisateur répond depuis la notification FCM
     * full-screen pendant que l'app démarre — la restauration d'auth puis le
     * handshake socket prennent quelques secondes, et un emit sur un `_socket`
     * encore null est JETÉ en silence (l'ACK ne vient jamais, le budget expire,
     * l'appel décroché meurt en Failure). Immédiat quand déjà connecté ;
     * au-delà de [CONNECT_WAIT_MS], échec rapide et explicite plutôt qu'un
     * budget ACK brûlé dans le vide.
     */
    private suspend fun awaitSocketConnected(): Boolean =
        withTimeoutOrNull(CONNECT_WAIT_MS) {
            socketManager.connectionState.first { it == SocketConnectionState.CONNECTED }
        } != null

    /** Join the call room after answering / on reconnect (fire-and-forget). */
    fun emitJoin(callId: String) = emit(SocketEventNames.CALL_JOIN, callId)

    /** Leave the call room without ending the call for the peer. */
    fun emitLeave(callId: String) = emit(SocketEventNames.CALL_LEAVE, callId)

    /** End the call for every participant. */
    /**
     * End the call for every participant. [reason] optionnel au schéma gateway
     * (`socketEndCallSchema`, minuscules+underscores) : `"rejected"` sur un
     * refus explicite — sans lui, le serveur résout tout end pré-décroché en
     * `missed` et le journal de l'appelant ment (« manqué » pour un refus).
     */
    fun emitEnd(callId: String, reason: String? = null) {
        if (reason == CallEndEmission.REJECTED) noteDeclined(callId)
        socketManager.emit(
            SocketEventNames.CALL_END,
            JSONObject().put("callId", callId).apply { reason?.let { put("reason", it) } },
        )
    }

    /** `true` quand la socket est ouverte : sinon un emit est jeté et la fin d'appel doit être différée. */
    val isSocketConnected: Boolean get() = socketManager.isConnected

    /**
     * Comme [emitEnd], avec l'accusé de la passerelle : [onResult] reçoit `true` quand elle a pris la fin en compte,
     * `false` sur un refus, une session finie ou un accusé absent. Sert à la réconciliation des fins différées.
     */
    fun emitEndAcked(callId: String, reason: String? = null, onResult: (Boolean) -> Unit) {
        if (reason == CallEndEmission.REJECTED) noteDeclined(callId)
        socketManager.emit(
            SocketEventNames.CALL_END,
            JSONObject().put("callId", callId).apply { reason?.let { put("reason", it) } },
        ) { args -> onResult((args.firstOrNull() as? JSONObject)?.optBoolean("success", false) == true) }
    }

    /** Signal the peer that the local microphone was muted/unmuted. */
    fun emitToggleAudio(callId: String, enabled: Boolean) {
        accessory(CallAccessoryRequest.MediaToggle, callId)
        socketManager.emit(SocketEventNames.CALL_TOGGLE_AUDIO, JSONObject().put("callId", callId).put("enabled", enabled))
    }

    /** Signal the peer that the local camera was turned off/on. */
    fun emitToggleVideo(callId: String, enabled: Boolean) {
        accessory(CallAccessoryRequest.MediaToggle, callId)
        socketManager.emit(SocketEventNames.CALL_TOGGLE_VIDEO, JSONObject().put("callId", callId).put("enabled", enabled))
    }

    /** Forward an SDP/ICE [signal] to the peer through the gateway relay. */
    fun emitSignal(callId: String, signal: JSONObject) =
        socketManager.emit(SocketEventNames.CALL_SIGNAL, JSONObject().put("callId", callId).put("signal", signal))

    /** Send the local SDP offer (caller, after the peer joins). iOS payload parity. */
    fun emitOffer(callId: String, sdp: String, to: String, from: String, negotiationId: Int) =
        emitSignal(callId, sdpSignal("offer", sdp, to, from, negotiationId))

    /**
     * Comme [emitOffer], avec l'accusé de la passerelle (iOS `emitCallSignalWithAck`, 3 s) : `true` quand elle a pris
     * l'offre en compte. `false` : socket jamais revenue, refus ou accusé absent (une ancienne passerelle) — l'appelant
     * renvoie selon `CallSignalRetryPolicy`, avec le MÊME `negotiationId`. Une socket qui se reconnecte est ATTENDUE
     * (bornée) plutôt que comptée comme un échec : sur un réseau qui vacille, l'offre part au retour au lieu de brûler
     * ses essais dans le vide.
     */
    suspend fun emitOfferAcked(callId: String, sdp: String, to: String, from: String, negotiationId: Int): Boolean =
        emitSignalAcked(callId, sdpSignal("offer", sdp, to, from, negotiationId))

    /** Comme [emitOfferAcked], pour la réponse. */
    suspend fun emitAnswerAcked(callId: String, sdp: String, to: String, from: String, negotiationId: Int): Boolean =
        emitSignalAcked(callId, sdpSignal("answer", sdp, to, from, negotiationId))

    private suspend fun emitSignalAcked(callId: String, signal: JSONObject): Boolean {
        if (!awaitSocketConnected()) return false
        val payload = JSONObject().put("callId", callId).put("signal", signal)
        return withTimeoutOrNull(SIGNAL_ACK_TIMEOUT_MS) {
            suspendCancellableCoroutine { continuation ->
                socketManager.emit(SocketEventNames.CALL_SIGNAL, payload) { args ->
                    if (continuation.isActive) {
                        continuation.resume((args.firstOrNull() as? JSONObject)?.optBoolean("success", false) == true)
                    }
                }
            }
        } == true
    }

    /** Send the local SDP answer (callee, in response to the remote offer). */
    fun emitAnswer(callId: String, sdp: String, to: String, from: String, negotiationId: Int) =
        emitSignal(callId, sdpSignal("answer", sdp, to, from, negotiationId))

    /**
     * Send one local ICE candidate. `sdpMLineIndex` MUST be a JSON number — the
     * gateway validates it as `z.number()` and drops the whole signal otherwise,
     * so ICE would never start and the call would hang in `new`.
     */
    fun emitIceCandidate(
        callId: String,
        candidate: String,
        sdpMLineIndex: Int,
        sdpMid: String?,
        to: String,
        from: String,
        negotiationId: Int,
    ) {
        val signal = JSONObject()
            .put("type", "ice-candidate")
            .put("candidate", candidate)
            .put("sdpMLineIndex", sdpMLineIndex)
            .put("to", to)
            .put("from", from)
            .put("negotiationId", negotiationId)
        sdpMid?.let { signal.put("sdpMid", it) }
        emitSignal(callId, signal)
    }

    private fun sdpSignal(type: String, sdp: String, to: String, from: String, negotiationId: Int): JSONObject =
        JSONObject()
            .put("type", type)
            .put("sdp", sdp)
            .put("to", to)
            .put("from", from)
            .put("negotiationId", negotiationId)

    // --- WebRTC-plumbing emits (parity with iOS MessageSocketManager) ---

    /**
     * Ask the gateway for fresh ICE (STUN/TURN) servers; it responds out-of-band
     * with `call:ice-servers-refreshed`. Fired on the TURN-credential-TTL refresh
     * timer and on ICE-restart. Parity with iOS `emitRequestIceServers`.
     */
    fun emitRequestIceServers(callId: String) {
        accessory(CallAccessoryRequest.TurnCredentials, callId)
        emit(SocketEventNames.CALL_REQUEST_ICE_SERVERS, callId)
    }

    /**
     * Le device passe en arrière-plan pendant CET appel — le gateway étend la
     * tolérance heartbeat (grâce 5 min, `BACKGROUND_HEARTBEAT_TIMEOUT_MS`) au
     * lieu de couper l'appel à 120 s de silence. Le schéma gateway exige un
     * `participantId` non vide mais le serveur résout le SIEN depuis la socket
     * authentifiée (jamais de confiance client) — le userId local suffit.
     */
    fun emitBackgrounded(callId: String, participantId: String) =
        socketManager.emit(
            SocketEventNames.CALL_BACKGROUNDED,
            JSONObject().put("callId", callId).put("participantId", participantId),
        )

    /** Retour au premier plan pendant CET appel — tolérance heartbeat normale. */
    fun emitForegrounded(callId: String, participantId: String) =
        socketManager.emit(
            SocketEventNames.CALL_FOREGROUNDED,
            JSONObject().put("callId", callId).put("participantId", participantId),
        )

    /**
     * CET appareil a commencé/arrêté de capturer l'écran de l'appel — le gateway
     * relaie `call:screen-capture-alert` au pair (signal privacy que les 3
     * plateformes affichent désormais). Parité iOS `emitCallScreenCaptureDetected` :
     * le schéma gateway exige un `participantId` non vide mais le serveur résout
     * le SIEN depuis la socket authentifiée (anti-usurpation, fix 2026-07-03) —
     * le userId local suffit.
     */
    fun emitScreenCaptureDetected(
        callId: String,
        participantId: String,
        isCapturing: Boolean,
        kind: CallCaptureKind = CallCaptureKind.RECORDING,
    ) =
        socketManager.emit(
            SocketEventNames.CALL_SCREEN_CAPTURE_DETECTED,
            JSONObject()
                .put("callId", callId)
                .put("participantId", participantId)
                .put("isCapturing", isCapturing)
                .put("kind", kind.wire),
        )

    /**
     * Demande au gateway de REJOUER tout appel encore en train de sonner que
     * cette socket a manqué — un ring parti pendant que l'app était fermée, un
     * blip réseau mid-ring, une reconnexion. Le serveur re-émet
     * `call:initiated` (fenêtre sonnerie < 60 s, jamais l'initiateur, jamais un
     * appel déjà quitté) ; le client dédoublonne par callId. À émettre à CHAQUE
     * authentification de la socket (avant elle, le gateway l'ignore), parité web
     * `call-socket-bridge.ts` — sans lui, un callee Android qui (re)connecte
     * mid-ring laisse l'appel sonner dans le vide jusqu'au missed.
     */
    fun emitCheckActive() {
        accessory(CallAccessoryRequest.StateQuery, null)
        socketManager.emit(SocketEventNames.CALL_CHECK_ACTIVE, JSONObject())
    }

    /**
     * Télémétrie de cycle de vie émise UNE fois à la fin de l'appel (parité iOS
     * `emitCallAnalytics`, fire-and-forget — le gateway log/persiste pour les
     * dashboards qualité). Le payload est décidé une seule fois par le pur
     * [me.meeshy.sdk.model.call.CallAnalytics.fields] ; cette méthode ne possède
     * que le transport (l'enveloppe JSON + la clé `callId`).
     */
    fun emitAnalytics(callId: String, fields: Map<String, Any>) =
        socketManager.emit(SocketEventNames.CALL_ANALYTICS, JSONObject(fields).put("callId", callId))

    /**
     * Liveness beat the gateway uses to detect a dead peer (heartbeat timeout →
     * zombie-call cleanup) instead of waiting for the multi-hour GC. Parity with
     * iOS `emitCallHeartbeat` — the gateway resolves the participant from the
     * socket's userId, so no from/to payload is needed.
     */
    fun emitHeartbeat(callId: String) = emit(SocketEventNames.CALL_HEARTBEAT, callId)

    /**
     * Report the periodic quality + cumulative data-usage snapshot. The `stats`
     * shape is decided once by the pure [CallQualityReport.statsFields] (iOS parity:
     * base metrics always present, bitrate/jitter only when positive); this method
     * owns only the transport. The last report before teardown carries the call
     * totals the gateway persists on the `CallSession`.
     */
    fun emitQualityReport(callId: String, report: CallQualityReport) =
        socketManager.emit(
            SocketEventNames.CALL_QUALITY_REPORT,
            JSONObject().put("callId", callId).put("stats", JSONObject(report.statsFields())),
        )

    /**
     * Notify the gateway a local ICE restart is in progress (network handoff /
     * connectivity loss) so it marks the call `reconnecting` and suppresses
     * premature cleanup. Parity with iOS `emitCallReconnecting`.
     */
    fun emitReconnecting(callId: String, participantId: String, attempt: Int) =
        socketManager.emit(
            SocketEventNames.CALL_RECONNECTING,
            JSONObject().put("callId", callId).put("participantId", participantId).put("attempt", attempt),
        )

    /**
     * Notify the gateway the ICE restart completed and the call is active again
     * (resets the call status to `active`). Parity with iOS `emitCallReconnected`.
     */
    fun emitReconnected(callId: String, participantId: String) =
        socketManager.emit(
            SocketEventNames.CALL_RECONNECTED,
            JSONObject().put("callId", callId).put("participantId", participantId),
        )

    private fun accessory(request: CallAccessoryRequest, callId: String?) =
        social.accessoryRequests.record(request, callId)

    private fun emit(event: String, callId: String) =
        socketManager.emit(event, JSONObject().put("callId", callId))

    private fun listen(event: String) {
        socketManager.on(event) { args ->
            val raw = (args.firstOrNull() as? JSONObject)?.toString() ?: return@on
            ArrivalStamp.under(arrivalTicket()) { publish(event, raw) }
        }
    }

    private fun publish(event: String, raw: String) {
        if (event == SocketEventNames.CALL_ERROR) {
            CallSignalMapper.callError(raw)?.let(_callErrors::emitArrived)
            return
        }
        CallSignalMapper.map(event, raw)?.let(_events::emitArrived)
        if (event == INITIATED_EVENT) {
            CallSignalMapper.incomingOffer(raw)?.takeUnless(declined::silences)?.let(_incomingOffers::emitArrived)
        }
        if (event == SIGNAL_EVENT) {
            CallSignalMapper.signalEnvelope(raw)?.let(_incomingSignals::emitArrived)
        }
        if (event == ICE_SERVERS_REFRESHED_EVENT) {
            CallSignalMapper.iceServersRefreshed(raw)?.let(_iceServersRefreshed::emitArrived)
        }
        if (event == PARTICIPANT_JOINED_EVENT) {
            CallSignalMapper.participantArrival(raw)?.let(_participantArrivals::emitArrived)
        }
        if (event == PARTICIPANT_LEFT_EVENT) {
            CallSignalMapper.participantLeft(raw)?.let(_participantLeft::emitArrived)
        }
        if (event == PEER_RECONNECTING_EVENT) {
            CallSignalMapper.peerReconnecting(raw)?.let(_peerReconnecting::emitArrived)
        }
        if (event == PEER_RECONNECTED_EVENT) {
            CallSignalMapper.peerReconnected(raw)?.let(_peerReconnected::emitArrived)
        }
        if (event == QUALITY_ALERT_EVENT) {
            CallSignalMapper.qualityAlert(raw)?.let(_qualityAlerts::emitArrived)
        }
        if (event == SCREEN_CAPTURE_ALERT_EVENT) {
            CallSignalMapper.screenCaptureAlert(raw)?.let(_screenCaptureAlerts::emitArrived)
        }
        if (event == TRANSLATED_SEGMENT_EVENT) {
            CallSignalMapper.translatedSegment(raw)?.let(_translatedSegments::emitArrived)
        }
        if (event == MEDIA_TOGGLED_EVENT) {
            CallSignalMapper.mediaToggle(raw)?.let(_mediaToggles::emitArrived)
        }
        CallSignalMapper.endedSignal(event, raw)?.let(_endedCalls::emitArrived)
    }

    private companion object {
        /** Matches the iOS `emitCallInitiate` 10 s ACK budget. */
        const val INITIATE_ACK_TIMEOUT_MS = 10_000L

        /** Budget d'accusé d'un `call:signal` d'offre/réponse : iOS `MessageSocketManager+CallSignaling` (3 s). */
        const val SIGNAL_ACK_TIMEOUT_MS = 3_000L

        /** ACK budget for `call:join`; a bit above the iOS 3 s to tolerate the emulator. */
        const val JOIN_ACK_TIMEOUT_MS = 5_000L

        /** ACK budget for the ring-time `call:join`: iOS `emitCallJoinWithAckDetailed` waits 6 s. */
        const val RING_JOIN_ACK_TIMEOUT_MS = 6_000L

        /**
         * Attente max de la connexion socket avant un initiate/join (cold start
         * depuis la notification full-screen : restauration d'auth + TLS +
         * handshake). Parité iOS : `CallManager` attend `isConnected` jusqu'à
         * 30 s dans son chemin de réponse — l'utilisateur A décroché, on tient
         * tant que la fenêtre de sonnerie serveur (60 s) le permet plutôt que
         * de perdre un appel qu'un connect à 12 s aurait sauvé.
         */
        const val CONNECT_WAIT_MS = 30_000L

        /** iOS : 250 ms entre le force-leave et `call:initiate`, le temps du commit côté passerelle. */
        const val FORCE_LEAVE_SETTLE_MS = 250L

        /** Message du fast-fail quand la socket n'a jamais connecté dans la fenêtre. */
        const val SOCKET_OFFLINE = "socket not connected"

        /** The single inbound frame that also carries incoming-offer identity. */
        const val INITIATED_EVENT = SocketEventNames.CALL_INITIATED

        /** The inbound frame carrying the SDP/ICE payload the WebRTC engine consumes. */
        const val SIGNAL_EVENT = SocketEventNames.CALL_SIGNAL

        /** The gateway's reply to [emitRequestIceServers], carrying fresh TURN/STUN. */
        const val ICE_SERVERS_REFRESHED_EVENT = SocketEventNames.CALL_ICE_SERVERS_REFRESHED

        /** A participant left the room without ending the call (group calls). */
        const val PARTICIPANT_LEFT_EVENT = SocketEventNames.CALL_PARTICIPANT_LEFT

        /** #25359 — another participant lost their network and comes back / is back (server-stamped identity). */
        const val PEER_RECONNECTING_EVENT = SocketEventNames.CALL_PEER_RECONNECTING
        const val PEER_RECONNECTED_EVENT = SocketEventNames.CALL_PEER_RECONNECTED

        const val PARTICIPANT_JOINED_EVENT = SocketEventNames.CALL_PARTICIPANT_JOINED

        /** The gateway flagging the REMOTE peer's sustained bad network. */
        const val QUALITY_ALERT_EVENT = SocketEventNames.CALL_QUALITY_ALERT

        /** The remote peer started/stopped a screen capture of the call. */
        const val SCREEN_CAPTURE_ALERT_EVENT = SocketEventNames.CALL_SCREEN_CAPTURE_ALERT

        /** A live (optionally translated) caption segment from the remote speaker. */
        const val TRANSLATED_SEGMENT_EVENT = SocketEventNames.CALL_TRANSLATED_SEGMENT

        /** The remote peer muted/unmuted the mic or toggled the camera. */
        const val MEDIA_TOGGLED_EVENT = SocketEventNames.CALL_MEDIA_TOGGLED

        /**
         * The server removing THIS device from a call it no longer has the
         * right to be in — end of conversation membership (left, banned,
         * removed by a moderator, thread deleted for oneself). The call may
         * carry on for the others; only this side's participation ends.
         *
         * Was deliberately absent while the gateway never emitted it (audit
         * appels 2026-07-11 — verified dead). The gateway emits it since cycle
         * 75 (`CallEventsHandler.endCallParticipationForDepartedMember`), and
         * it is the ONLY frame telling this device it was taken out: the
         * `call:participant-left` that follows a departure names the departing
         * peer to those who REMAIN, and our sockets have just been evicted
         * from the call room anyway.
         */
        const val FORCE_LEAVE_EVENT = SocketEventNames.CALL_FORCE_LEAVE

        val INBOUND_EVENTS = listOf(
            INITIATED_EVENT,
            SIGNAL_EVENT,
            ICE_SERVERS_REFRESHED_EVENT,
            PARTICIPANT_LEFT_EVENT,
            PEER_RECONNECTING_EVENT,
            PEER_RECONNECTED_EVENT,
            QUALITY_ALERT_EVENT,
            SCREEN_CAPTURE_ALERT_EVENT,
            TRANSLATED_SEGMENT_EVENT,
            MEDIA_TOGGLED_EVENT,
            SocketEventNames.CALL_PARTICIPANT_JOINED,
            SocketEventNames.CALL_ENDED,
            SocketEventNames.CALL_MISSED,
            FORCE_LEAVE_EVENT,
            SocketEventNames.CALL_ERROR,
            SocketEventNames.CALL_ALREADY_ANSWERED,
        )
    }
}
