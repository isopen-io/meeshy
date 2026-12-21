package me.meeshy.sdk.model.call

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import me.meeshy.sdk.model.call.group.GroupCallEvidence

/**
 * Identity of a **second** incoming call that arrives while another call is
 * already active — the "call waiting" scenario. iOS surfaces this as a
 * `CallWaitingBannerView` (accept-and-swap / reject / 15 s auto-dismiss-as-reject);
 * this is the pure identity that banner renders and the reject / answer emits are
 * keyed by.
 *
 * A [WaitingCall] is only ever built for a frame that carries a real [callId] —
 * there is nothing to reject or answer without the server id every outbound emit
 * uses.
 */
data class WaitingCall(
    val callId: String,
    val callerId: String,
    val callerName: String,
    val isVideo: Boolean,
    /**
     * The room the offer rings in ([CallInitiatedPayload.conversationId]), blank when
     * the frame does not carry it. Threaded into the call screen so « Réduire » has a
     * real chat to open.
     */
    val conversationId: String = "",
    /**
     * La sonnerie dit sa conversation de groupe (`conversationType`, ou `isGroup`) : l'appel le sait dès la sonnerie,
     * sans attendre une sonde (#23632). Absent d'une passerelle antérieure : `false`, la sonde décide comme avant.
     */
    val isGroupConversation: Boolean = false,
    /**
     * Le nom du groupe que la sonnerie sert (`conversationTitle`), pour un appel de groupe seulement : `null` pour un
     * tête-à-tête, un titre absent (passerelle antérieure), nul ou blanc — la sonnerie reste alors celle d'avant (#23709).
     */
    val groupTitle: String? = null,
    /** Les relais que la sonnerie a servis à l'appelé (écartés : identifiants > 1 024 caractères) ; vide d'une passerelle antérieure. */
    val iceServers: List<SocketIceServer> = emptyList(),
    /**
     * Une INVITATION explicite dans un appel en cours (`invitedBy`) : un geste neuf de quelqu'un, qui resonne même un appel
     * déjà refusé ([DeclinedCallMemory]). Faux d'une sonnerie ordinaire ou d'une relecture `call:check-active`.
     */
    val isInvitation: Boolean = false,
) {
    companion object {
        /**
         * Build a [WaitingCall] from an inbound `call:initiated` frame, or `null`
         * when the payload carries no [CallInitiatedPayload.callId] (nothing to act
         * on). The caller name resolves display name → username → user id → the
         * shared fallback (parity with [CallRecord.displayName], skipping blank
         * candidates); [isVideo] follows the payload media [CallInitiatedPayload.type]
         * (`"video"`), any other value — including absence — treated as audio.
         */
        fun from(payload: CallInitiatedPayload): WaitingCall? {
            if (payload.callId.isBlank()) return null
            val initiator = payload.initiator
            val isGroupConversation = GroupCallEvidence.declaredGroupConversation(payload.conversationType, payload.isGroup == true)
            return WaitingCall(
                callId = payload.callId,
                callerId = initiator?.userId.orEmpty(),
                callerName = resolveName(initiator),
                isVideo = payload.type == VIDEO_TYPE,
                conversationId = payload.conversationId.orEmpty(),
                isGroupConversation = isGroupConversation,
                groupTitle = GroupCallEvidence.declaredGroupTitle(payload.conversationTitle, isGroupConversation),
                iceServers = CallTurnCredentialsLaw.fromRing(payload.iceServers),
                isInvitation = namesAnInviter(payload.invitedBy),
            )
        }

        /** Une invitation se reconnaît à l'identifiant de qui invite : tout autre `invitedBy` est une sonnerie ordinaire. */
        private fun namesAnInviter(invitedBy: JsonElement?): Boolean =
            ((invitedBy as? JsonObject)?.get("userId") as? JsonPrimitive)?.takeIf { it.isString }?.content?.isNotBlank() == true

        private fun resolveName(initiator: CallInitiatorInfo?): String {
            initiator?.displayName?.let { if (it.isNotBlank()) return it }
            initiator?.username?.let { if (it.isNotBlank()) return it }
            initiator?.userId?.let { if (it.isNotBlank()) return it }
            return WAITING_CALL_FALLBACK_NAME
        }

        private const val VIDEO_TYPE = "video"
    }
}

/** Displayed when a waiting call arrives with no resolvable caller identity. */
const val WAITING_CALL_FALLBACK_NAME: String = "Inconnu"
