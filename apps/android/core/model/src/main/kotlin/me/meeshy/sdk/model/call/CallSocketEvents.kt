package me.meeshy.sdk.model.call

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

/**
 * Kotlin payload types for the inbound `call:*` Socket.IO events, at parity with
 * the iOS `MessageSocketManager` listen table (`MessageSocketManager.swift`).
 * Faithful field names mirror the gateway wire format so a frame decodes 1:1.
 *
 * These are pure data carriers. The decision of "which frame becomes which
 * [CallEvent]" lives in [CallSignalMapper] — the single tested source of truth.
 *
 * Unknown/extra keys are tolerated by the mapper's lenient `Json`; only the
 * fields required to identify a call are non-nullable, so a frame missing them
 * fails to decode and is treated as inert rather than mapped.
 */

/** Nested SDP/ICE signal carried by `call:signal`. `type` ∈ offer|answer|ice-candidate. */
@Serializable
data class CallSignalPayload(
    val type: String,
    val sdp: String? = null,
    val candidate: String? = null,
    val sdpMLineIndex: Int? = null,
    val sdpMid: String? = null,
    val from: String? = null,
    val to: String? = null,
    val negotiationId: Int? = null,
)

/** `call:initiated` — an incoming-call offer arriving on the callee's sockets. */
@Serializable
data class CallInitiatedPayload(
    val callId: String,
    val conversationId: String? = null,
    /** Architecture mode (`"p2p"`/`"sfu"`), NOT the media type. */
    val mode: String? = null,
    /** Media type (`"audio"`/`"video"`); absence is treated as audio. */
    val type: String? = null,
    val initiator: CallInitiatorInfo? = null,
    /** `Conversation.type` de l'appel (`direct` / `group`) — absent d'une passerelle antérieure (#23632). */
    val conversationType: String? = null,
    /** La passerelle dit l'appel de groupe (#8433) — absent : lire [conversationType]. */
    val isGroup: Boolean? = null,
    /** Le titre du groupe — `null` pour un tête-à-tête ou un groupe sans titre, absent d'une passerelle antérieure (#23709). */
    val conversationTitle: String? = null,
    /**
     * Les serveurs ICE (STUN/TURN) de l'APPELÉ, joints par la passerelle à la sonnerie (`call-ring.ts`) : lus tels quels,
     * sans typer, pour qu'une forme inattendue ne fasse jamais perdre la sonnerie ([CallTurnCredentialsLaw.fromRing]).
     * Absent d'une passerelle antérieure : l'appelé les obtient à l'ACK de `call:join`, comme avant.
     */
    val iceServers: JsonElement? = null,
    /**
     * #8433 — présent sur la copie remise à une personne INVITÉE dans un appel en cours ; absent d'une sonnerie ordinaire
     * ou d'une relecture `call:check-active`. Lu sans typer, comme [iceServers] : une forme inattendue ne fait jamais
     * perdre la sonnerie ([WaitingCall.isInvitation]).
     */
    val invitedBy: JsonElement? = null,
)

@Serializable
data class CallInitiatorInfo(
    val userId: String,
    val username: String? = null,
    val displayName: String? = null,
    val avatar: String? = null,
)

/** `call:signal` — the SDP/ICE envelope. */
@Serializable
data class CallSignalEnvelope(
    val callId: String,
    val signal: CallSignalPayload,
)

/** `call:ice-servers-refreshed` — fresh STUN/TURN servers for the WebRTC engine. */
@Serializable
data class IceServersRefreshedPayload(
    val callId: String? = null,
    val iceServers: List<SocketIceServer> = emptyList(),
    val ttl: Int? = null,
)

/** `call:participant-joined` — the peer joined the room; the caller now offers. */
@Serializable
data class CallParticipantPayload(
    val callId: String,
    val participant: CallParticipantRef? = null,
    val mode: String? = null,
    /** #19792 — what the arriving peer declared in `call:join`; absent from an older gateway or peer. */
    val mediaConnectionKept: Boolean? = null,
)

/** The nested participant object a `call:participant-joined` frame carries. */
@Serializable
data class CallParticipantRef(
    val userId: String? = null,
    val username: String? = null,
    val displayName: String? = null,
    val avatar: String? = null,
    val isAudioEnabled: Boolean? = null,
    val isVideoEnabled: Boolean? = null,
)

/** `call:ended` — the definitive teardown, carrying the end [reason]. */
@Serializable
data class CallEndedPayload(
    val callId: String,
    val duration: Int? = null,
    val endedBy: String? = null,
    /** `"missed"`/`"rejected"`/`"completed"`/`"connectionLost"`/`"failed"`/… */
    val reason: String? = null,
)

/** `call:missed` — dedicated ring-timeout event (emitted alongside `call:ended`). */
@Serializable
data class CallMissedPayload(
    val callId: String,
    val conversationId: String? = null,
    val callerId: String? = null,
    val callerName: String? = null,
)

/**
 * `call:force-leave` — the server removes THIS recipient from the call, which
 * carries on for everyone else. Emitted to the recipient's personal room by an
 * end of conversation membership (left, banned, removed by a moderator, thread
 * deleted for oneself): the gateway has already stamped their `leftAt` and
 * evicted their sockets from the call room, so this frame is the only way they
 * learn of it.
 *
 * Distinct from [CallParticipantLeftPayload], which speaks of a PEER. Only the
 * call id is load-bearing — `reason` is diagnostic.
 */
@Serializable
data class CallForceLeavePayload(
    val callId: String,
    val reason: String? = null,
)

/** `call:media-toggled` — the remote peer muted/unmuted their mic or camera. */
@Serializable
data class CallMediaTogglePayload(
    val callId: String,
    val participantId: String? = null,
    /** The toggling user's id — a group call keys its roster by it (`participantId` is the database row). */
    val userId: String? = null,
    val mediaType: String,
    val enabled: Boolean,
)

/** `call:error` — a call-level failure outside the initiate ACK path. */
@Serializable
data class CallErrorPayload(
    val code: String? = null,
    val message: String? = null,
    val callId: String? = null,
)

/** `call:already-answered` — one of the user's OTHER devices took the call. */
@Serializable
data class CallAlreadyAnsweredPayload(
    val callId: String,
    /** #26247 — a call this device held was taken back by another one; absent from a plain answer race. */
    val takenOver: Boolean = false,
)

/**
 * `call:participant-left` — a participant left the room WITHOUT ending the call
 * (group calls; a 1:1 teardown rides `call:ended` instead). [mode] is the
 * architecture the call survives under (`"p2p"`/`"sfu"` — an SFU call can fall
 * back to P2P when only two participants remain).
 */
@Serializable
data class CallParticipantLeftPayload(
    val callId: String,
    val participantId: String? = null,
    val userId: String? = null,
    val mode: String? = null,
)

/**
 * `call:peer-reconnecting` (#24471) — the gateway tells those who STAYED in the call that another participant lost
 * their network and is trying to come back. The identity is stamped by the server from the sender's authenticated
 * socket: [userId] is the account, [participantId] is `CallParticipant.participantId` — NOT the row id that
 * `call:participant-left` carries, so the two never match on that field. Find the peer by [userId], always. A frame
 * without a user id names nobody and is inert (see [CallSignalMapper.peerReconnecting]). [attempt] is the sender's try
 * counter, diagnostic only.
 */
@Serializable
data class CallPeerReconnectingPayload(
    val callId: String,
    val participantId: String? = null,
    val userId: String? = null,
    val attempt: Int = 0,
)

/** `call:peer-reconnected` (#24471) — the end of [CallPeerReconnectingPayload], same server stamp: match by [userId]. */
@Serializable
data class CallPeerReconnectedPayload(
    val callId: String,
    val participantId: String? = null,
    val userId: String? = null,
)

/**
 * `call:quality-alert` — the gateway flags the REMOTE peer's sustained bad
 * network (two consecutive reports past threshold). [metric] ∈
 * rtt|packetLoss|bitrate|jitter; drives a transient "your contact's connection
 * is unstable" indicator (iOS `isRemoteQualityDegraded` parity).
 */
@Serializable
data class CallQualityAlertPayload(
    val callId: String,
    val participantId: String? = null,
    val metric: String? = null,
    val value: Double? = null,
    val threshold: Double? = null,
)

/**
 * `call:screen-capture-alert` — the remote peer started/stopped capturing the
 * call screen. Drives the privacy warning banner (iOS `isRemoteScreenCapturing`
 * parity); [isCapturing] is the whole signal, so a frame without it is inert.
 */
@Serializable
data class CallScreenCaptureAlertPayload(
    val callId: String,
    val participantId: String? = null,
    val isCapturing: Boolean,
    val userId: String? = null,
    val kind: String? = null,
) {
    /** #16665 — sans `kind` (passerelle antérieure), l'alerte parle d'un enregistrement d'écran. */
    val captureKind: CallCaptureKind get() = CallCaptureKind.ofAlert(kind)
}

/**
 * `call:translated-segment` — a live caption segment from the remote speaker,
 * already translated server-side when ZMQ translation is available.
 * `translatedText == null` means the relay carries only the original [CallTranslatedSegmentRef.text];
 * consumers fall back to displaying it (same contract as the web/iOS clients).
 */
@Serializable
data class CallTranslatedSegmentPayload(
    val callId: String,
    val segment: CallTranslatedSegmentRef,
)

/** The nested caption body a `call:translated-segment` frame carries. */
@Serializable
data class CallTranslatedSegmentRef(
    /** #13333 — the cross-transport merge key minted by the speaker's device (absent from legacy peers). */
    val id: String? = null,
    val text: String,
    val translatedText: String? = null,
    val speakerId: String? = null,
    val startMs: Double? = null,
    val endMs: Double? = null,
    val isFinal: Boolean = false,
    val sourceLanguage: String? = null,
    val targetLanguage: String? = null,
    val confidence: Double? = null,
    /** Server-stamped speaker name (anti-spoof); the receiver still prefers its own roster. */
    val speakerDisplayName: String? = null,
    /** Wall-clock capture time (epoch ms) — the journal ordering key. */
    val capturedAtMs: Long? = null,
)
