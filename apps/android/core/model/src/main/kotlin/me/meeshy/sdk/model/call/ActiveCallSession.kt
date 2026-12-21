package me.meeshy.sdk.model.call

import kotlinx.serialization.Serializable

/**
 * The gateway's `callSessionSchema` payload — `GET /conversations/:id/active-call`
 * and the crash-recovery `GET /calls/active`. Port of iOS `ActiveCallSession`
 * (`CallModels.swift`): reconciles a device's local call state with the
 * server's after the local call session was lost (app relaunch, crash) while
 * the call itself is still ongoing.
 *
 * Wire truths (bug 2026-07-12, fixed gateway-side `223e07134`):
 * - [mode] carries the WebRTC ARCHITECTURE (p2p|sfu) — it is never "video";
 * - the audio/video nature travels in the whitelisted [metadata] `type`;
 * - pre-whitelist sessions carry no metadata and must decode as audio.
 */
@Serializable
data class ActiveCallSession(
    val id: String,
    val conversationId: String,
    val mode: String,
    val status: String,
    val metadata: ActiveCallMetadata? = null,
    val participants: List<ActiveCallParticipant> = emptyList(),
) {
    /** `metadata.type` is the REST source of truth; [mode] stays as a forward-compatibility fallback only. */
    val isVideo: Boolean get() = (metadata?.type ?: mode) == "video"

    /**
     * The other participant of a direct call — the first entry still IN the call
     * whose userId isn't [currentUserId] (a departed row is never the peer to rejoin). Null for group calls or an unpopulated roster.
     */
    fun remoteParticipant(currentUserId: String): ActiveCallParticipant? =
        participants.firstOrNull { it.userId != currentUserId && !it.hasLeft }

    /** Someone other than [currentUserId] is still in the call: worth JOINING rather than restarting (#9111). */
    fun hasOtherActiveParticipant(currentUserId: String): Boolean = remoteParticipant(currentUserId) != null

    /** [currentUserId] still holds a live row — the server keeps them in the call (reconnect grace). */
    fun isStillIn(currentUserId: String): Boolean = participants.any { it.userId == currentUserId && !it.hasLeft }
}

/**
 * The whitelisted slice of `CallSession.metadata` the gateway serializes
 * (`callSessionSchema` — every other metadata key is stripped for privacy).
 */
@Serializable
data class ActiveCallMetadata(
    val type: String? = null,
)

/** One roster entry of an active call, with its populated user when available. */
@Serializable
data class ActiveCallParticipant(
    val userId: String,
    val user: ActiveCallParticipantUser? = null,
    /** Set once the participant left the call (iOS `hasLeft`); a present member has none. */
    val leftAt: String? = null,
    /** The member's microphone as the gateway last knew it (`isAudioEnabled` flattened); absent from older payloads. */
    val isMuted: Boolean? = null,
    /** The member's camera as the gateway last knew it (`isVideoEnabled` flattened); absent from older payloads. */
    val isVideoOff: Boolean? = null,
) {
    val hasLeft: Boolean get() = leftAt != null
}

/** The `userMinimalSchema` slice populated on call participants. */
@Serializable
data class ActiveCallParticipantUser(
    val id: String,
    val username: String,
    val displayName: String? = null,
    val avatar: String? = null,
)
