package me.meeshy.sdk.model.call

import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.call.group.GroupCallArrival

/**
 * Pure mapper: an inbound `call:*` Socket.IO frame → the [CallEvent] the
 * [CallStateMachine] understands, or `null` when the frame is inert to the FSM
 * (plumbing such as ICE candidates / renegotiation offers / media-toggles) or
 * cannot be decoded.
 *
 * Faithful to the iOS `MessageSocketManager` listen table: `call:initiated`,
 * `call:signal` (offer|answer|ice-candidate), `call:participant-joined`,
 * `call:ended`, `call:missed`, `call:media-toggled`, `call:error`,
 * `call:already-answered`. Total and side-effect-free — an unknown event name,
 * an unhandled signal type, or a malformed payload all yield `null` so a bad
 * frame can never crash or drive an illegal transition.
 */
object CallSignalMapper {

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
    }

    fun map(eventName: String, rawJson: String): CallEvent? = runCatching {
        when (eventName) {
            "call:initiated" -> {
                json.decodeFromString<CallInitiatedPayload>(rawJson)
                CallEvent.ReceiveIncoming
            }
            "call:participant-joined" -> {
                val payload = json.decodeFromString<CallParticipantPayload>(rawJson)
                CallEvent.ParticipantJoined(
                    peerId = payload.participant?.userId,
                    mediaConnectionKept = payload.mediaConnectionKept == true,
                )
            }
            "call:signal" -> mapSignal(json.decodeFromString<CallSignalEnvelope>(rawJson))
            // `call:ended` / `call:missed` are **identity-gated** teardown — decoded
            // by [endedSignal], not folded here. They are inert to the identity-less
            // FSM-facing stream so a *waiting* call's teardown (fanned out to a busy
            // user's rooms) can never blindly reduce the *active* call.
            // `call:force-leave` joins them for the same reason: it is a
            // teardown of THIS call, and it must be gated on the active id
            // rather than blindly reducing whatever call the FSM holds.
            // `call:already-answered` names the call another device of the account took: a cession of THAT
            // call, never a teardown of the current one — decoded by [endedSignal] with its id (#25700).
            "call:ended", "call:missed", "call:force-leave", "call:already-answered" -> null
            "call:media-toggled" -> {
                json.decodeFromString<CallMediaTogglePayload>(rawJson)
                null
            }
            "call:error" -> mapError(json.decodeFromString<CallErrorPayload>(rawJson))
            // Group/UX side-channels — decoded by the dedicated parallel decodes
            // ([participantLeft]/[peerReconnecting]/[peerReconnected]/[qualityAlert]/[screenCaptureAlert]/[translatedSegment]),
            // inert to the 1:1 FSM: a participant leaving is not a teardown
            // (`call:ended` is), and quality/capture/caption frames never drive a
            // phase transition.
            "call:participant-left", "call:peer-reconnecting", "call:peer-reconnected", "call:quality-alert",
            "call:screen-capture-alert", "call:translated-segment",
            -> null
            else -> null
        }
    }.getOrNull()

    /**
     * Decode the **identity** of an inbound `call:initiated` frame into a
     * [WaitingCall], or `null` when the frame is malformed or carries no call id.
     *
     * The FSM-facing [map] deliberately discards identity ([CallEvent.ReceiveIncoming]
     * carries none); this parallel, side-effect-free decode surfaces the caller +
     * media so a *second* incoming call arriving while busy can be rendered as a
     * call-waiting banner (and rejected / answered by its own id).
     */
    fun incomingOffer(rawJson: String): WaitingCall? = runCatching {
        WaitingCall.from(json.decodeFromString<CallInitiatedPayload>(rawJson))
    }.getOrNull()

    /**
     * Decode a `call:signal` frame into its full [CallSignalEnvelope] — the SDP or
     * ICE payload the WebRTC engine consumes. The FSM-facing [map] keeps only a
     * marker (and drops offers/candidates); this parallel, total, side-effect-free
     * decode is the WebRTC data path. `null` on a malformed frame.
     */
    fun signalEnvelope(rawJson: String): CallSignalEnvelope? = runCatching {
        json.decodeFromString<CallSignalEnvelope>(rawJson)
    }.getOrNull()

    /** Décode un `call:error` : son code, l'appel visé (absent chez une passerelle ancienne) et son texte. */
    fun callError(rawJson: String): CallErrorSignal? = runCatching {
        val payload = json.decodeFromString<CallErrorPayload>(rawJson)
        CallErrorSignal(payload.code, payload.callId, payload.message)
    }.getOrNull()

    /**
     * Decode a `call:ice-servers-refreshed` frame: the call it answers, the fresh STUN/TURN servers and their
     * lifetime (`ttl`, seconds), which re-arms the next refresh (#13773, iOS `CallTurnCredentials`). `null` on a
     * malformed frame.
     */
    fun iceServersRefreshed(rawJson: String): IceServersRefreshedPayload? = runCatching {
        json.decodeFromString<IceServersRefreshedPayload>(rawJson)
    }.getOrNull()

    /**
     * Decode an inbound teardown frame (`call:ended` / `call:missed` /
     * `call:force-leave`, and the `call:already-answered` cession) into the
     * identity-carrying [CallEndedSignal] — the ended call's id plus the
     * [CallEvent] the FSM reduces iff that id is the *active* call's — or `null`
     * when the frame is not a teardown, is malformed, or carries no (blank) id.
     *
     * The FSM-facing [map] deliberately returns `null` for these frames; this
     * parallel, total, side-effect-free decode is the **only** teardown path, so
     * the consumer can gate the FSM teardown on the active id (only the active
     * call's own end reduces it) while dismissing a call-waiting banner keyed by
     * the *waiting* call's id via [CallWaitingEvent.RemotelyEnded]. A blank/absent
     * id yields `null` — an untargetable teardown is dropped, never applied to an
     * arbitrary call.
     */
    fun endedSignal(eventName: String, rawJson: String): CallEndedSignal? = runCatching {
        when (eventName) {
            "call:ended" -> {
                val payload = json.decodeFromString<CallEndedPayload>(rawJson)
                payload.callId.takeIf { it.isNotBlank() }?.let { CallEndedSignal(it, endedEvent(payload)) }
            }
            "call:missed" -> {
                val payload = json.decodeFromString<CallMissedPayload>(rawJson)
                payload.callId.takeIf { it.isNotBlank() }?.let { CallEndedSignal(it, CallEvent.RingTimeout) }
            }
            // `call:force-leave` — the server took THIS device out of the call
            // (end of conversation membership: left, banned, removed, thread
            // deleted for oneself). The call itself may well carry on for the
            // others; what ends is this side's participation, so the local
            // teardown is exactly a remote hang-up as far as the FSM is
            // concerned. Identity-gated like its two siblings: the frame names
            // the call it removes us from, never "the current call".
            "call:force-leave" -> {
                val payload = json.decodeFromString<CallForceLeavePayload>(rawJson)
                payload.callId.takeIf { it.isNotBlank() }?.let { CallEndedSignal(it, CallEvent.RemoteHangUp) }
            }
            // `call:already-answered` — another device of the account took the call. Carries the id of the call
            // taken (iOS `callAlreadyAnswered`, web `engine.ts`): the consumer yields only when it is the call
            // it rings or connects — or, marked `takenOver` (#26247), a call it holds —, and merely drops a waiting
            // banner otherwise.
            "call:already-answered" -> {
                val payload = json.decodeFromString<CallAlreadyAnsweredPayload>(rawJson)
                val event = if (payload.takenOver) CallEvent.ContinuedElsewhere else CallEvent.RemoteHangUp
                payload.callId.takeIf { it.isNotBlank() }
                    ?.let { CallEndedSignal(it, event, answeredElsewhere = true) }
            }
            else -> null
        }
    }.getOrNull()

    /**
     * Decode a `call:participant-joined` frame into the call it joins and the arrival a group call admits to its
     * roster (name, avatar, media) — the FSM-facing [map] keeps only the joiner's id. `null` on a malformed frame,
     * a blank call id or a joiner without id.
     */
    fun participantArrival(rawJson: String): CallParticipantArrival? = runCatching {
        val payload = json.decodeFromString<CallParticipantPayload>(rawJson)
        val ref = payload.participant
        val userId = ref?.userId?.takeIf { it.isNotBlank() }
        if (payload.callId.isBlank() || userId == null) return@runCatching null
        CallParticipantArrival(
            callId = payload.callId,
            arrival = GroupCallArrival(
                userId = userId,
                displayName = ref.displayName?.takeIf { it.isNotBlank() } ?: ref.username?.takeIf { it.isNotBlank() },
                avatarUrl = ref.avatar?.takeIf { it.isNotBlank() },
                isAudioEnabled = ref.isAudioEnabled,
                isVideoEnabled = ref.isVideoEnabled,
            ),
        )
    }.getOrNull()

    /**
     * Decode a `call:participant-left` frame — a participant left the room
     * without ending the call (group calls; a 1:1 teardown rides `call:ended`).
     * `null` on a malformed frame or a blank call id, so an untargetable roster
     * change is dropped rather than applied to an arbitrary call.
     */
    fun participantLeft(rawJson: String): CallParticipantLeftPayload? = runCatching {
        json.decodeFromString<CallParticipantLeftPayload>(rawJson).takeIf { it.callId.isNotBlank() }
    }.getOrNull()

    /**
     * Decode a `call:peer-reconnecting` frame (#24471). `null` on a malformed frame, a blank call id or a blank user
     * id: the peer is found by user id (never by `participantId`, which is not the row id `call:participant-left`
     * carries), so a frame that names nobody cannot mark anyone.
     */
    fun peerReconnecting(rawJson: String): CallPeerReconnectingPayload? = runCatching {
        json.decodeFromString<CallPeerReconnectingPayload>(rawJson).takeIf { it.callId.isNotBlank() && !it.userId.isNullOrBlank() }
    }.getOrNull()

    /** Decode a `call:peer-reconnected` frame (#24471) — same identity law as [peerReconnecting]. */
    fun peerReconnected(rawJson: String): CallPeerReconnectedPayload? = runCatching {
        json.decodeFromString<CallPeerReconnectedPayload>(rawJson).takeIf { it.callId.isNotBlank() && !it.userId.isNullOrBlank() }
    }.getOrNull()

    /**
     * Decode a `call:quality-alert` frame — the gateway flagging the REMOTE
     * peer's sustained bad network. `null` on a malformed frame or a blank
     * call id (the indicator is gated on the active call's id).
     */
    fun qualityAlert(rawJson: String): CallQualityAlertPayload? = runCatching {
        json.decodeFromString<CallQualityAlertPayload>(rawJson).takeIf { it.callId.isNotBlank() }
    }.getOrNull()

    /**
     * Decode a `call:screen-capture-alert` frame — the remote peer
     * starting/stopping a screen capture of the call. A frame missing the
     * `isCapturing` flag fails to decode (it IS the signal); `null` then, and on
     * a blank call id.
     */
    fun screenCaptureAlert(rawJson: String): CallScreenCaptureAlertPayload? = runCatching {
        json.decodeFromString<CallScreenCaptureAlertPayload>(rawJson).takeIf { it.callId.isNotBlank() }
    }.getOrNull()

    /**
     * Decode a `call:translated-segment` frame — a live caption from the remote
     * speaker, translated server-side when available. A frame missing the
     * segment or its `text` fails to decode; `null` then, and on a blank call id.
     */
    fun translatedSegment(rawJson: String): CallTranslatedSegmentPayload? = runCatching {
        json.decodeFromString<CallTranslatedSegmentPayload>(rawJson).takeIf { it.callId.isNotBlank() }
    }.getOrNull()

    /**
     * Decode a `call:media-toggled` frame — the remote peer muting/unmuting the
     * mic or turning the camera off/on. Inert to the FSM ([map] keeps returning
     * `null`); this parallel, total, side-effect-free decode feeds the "peer is
     * muted / camera off" indicators (iOS parity: `callMediaToggled` →
     * `isRemoteAudioEnabled`/`isRemoteVideoEnabled`). `null` on a malformed
     * frame or a blank call id.
     */
    fun mediaToggle(rawJson: String): CallMediaTogglePayload? = runCatching {
        json.decodeFromString<CallMediaTogglePayload>(rawJson).takeIf { it.callId.isNotBlank() }
    }.getOrNull()

    /**
     * Only the callee's SDP `answer` advances the FSM (Offering → Connecting).
     * Renegotiation `offer`s and `ice-candidate`s are WebRTC plumbing — inert to
     * the phase machine.
     */
    private fun mapSignal(envelope: CallSignalEnvelope): CallEvent? =
        when (envelope.signal.type) {
            "answer" -> CallEvent.RemoteAnswer
            else -> null
        }

    /**
     * A `missed` reason carries [CallEvent.RingTimeout] (parity with the dedicated `call:missed` event the gateway
     * emits alongside), `rejected` / `declined` a [CallEvent.RemoteReject] (iOS `CallEndReasonMapper`, web
     * `mapServerEndReason`), a transient failure a [CallEvent.ConnectionFailed] ; any other reason, or none, is a
     * [CallEvent.RemoteHangUp].
     */
    private fun endedEvent(payload: CallEndedPayload): CallEvent = endedEvent(payload.reason)

    /** The FSM event of a call ended server-side for [reason] — `call:ended`, or a rejoin refused `CALL_ENDED` (#13765). */
    fun endedEvent(reason: String?): CallEvent =
        when (reason) {
            "missed" -> CallEvent.RingTimeout
            "rejected", "declined" -> CallEvent.RemoteReject
            // A server/peer-signalled TRANSIENT failure must reach the FSM as a
            // ConnectionFailed (→ retryable Ended(Failed)), NOT a RemoteHangUp
            // (→ non-retryable Ended(Remote)). Mirrors iOS `handleRemoteEnd`
            // (`failed`/`connectionlost` → `.connectionLost`, retryable) so the
            // « Réessayer » affordance appears on all three platforms even when a
            // peer-signalled drop beats the caller's own reconnect-budget cutoff.
            "failed", "connectionLost" -> CallEvent.ConnectionFailed(reason ?: "failed")
            else -> CallEvent.RemoteHangUp
        }

    private fun mapError(payload: CallErrorPayload): CallEvent =
        CallEvent.ConnectionFailed(payload.message ?: payload.code ?: "Call error")
}

/** A `call:participant-joined` frame, decoded for a group call's roster. */
data class CallParticipantArrival(val callId: String, val arrival: GroupCallArrival)
