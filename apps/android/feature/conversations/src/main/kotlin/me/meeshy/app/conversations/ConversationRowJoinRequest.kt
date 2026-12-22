package me.meeshy.app.conversations

import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.call.group.GroupCallEvidence
import me.meeshy.sdk.theme.displayTitle

/**
 * Rejoindre depuis la liste un appel encore vivant (#23770, iOS `LiveCallJoinRequest(conversation:)`) : l'identifiant
 * serveur de l'appel, son média, et la conversation de groupe que la LISTE connaît (son type, ou ce que la sonnerie en a
 * dit) — la règle du fil (#23745) : l'écran d'appel se remet au maillage dès son ouverture, sans attendre sa sonde.
 */
data class ConversationRowJoinRequest(
    val callId: String,
    val conversationId: String,
    val callerName: String,
    val callerId: String,
    val isVideo: Boolean,
    val isGroupConversation: Boolean,
    val groupTitle: String?,
) {
    companion object {
        fun of(conversation: ApiConversation, live: ConversationLiveCall, currentUserId: String?): ConversationRowJoinRequest {
            val isGroup = live.isGroupConversation || GroupCallEvidence.fromConversationType(conversation.type)
            val title = conversation.displayTitle(currentUserId)
            return ConversationRowJoinRequest(
                callId = live.callId,
                conversationId = conversation.id,
                callerName = if (isGroup) title else live.callerName.ifBlank { title },
                callerId = live.callerId,
                isVideo = live.isVideo,
                isGroupConversation = isGroup,
                groupTitle = if (isGroup) (live.groupTitle ?: title) else null,
            )
        }
    }
}
