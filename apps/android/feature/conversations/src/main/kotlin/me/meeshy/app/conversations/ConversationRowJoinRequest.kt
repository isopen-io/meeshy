package me.meeshy.app.conversations

import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.call.group.GroupCallEvidence
import me.meeshy.sdk.model.preview.ConversationActiveCall
import me.meeshy.sdk.theme.displayTitle
import me.meeshy.sdk.theme.otherParticipantUserId

/**
 * Rejoindre depuis la liste l'appel en cours d'une conversation (#23770, iOS `LiveCallJoinRequest(conversation:)`) :
 * l'appel que la passerelle SERT sur la ligne (`activeCall`, posé par la liste et tenu par `conversation:updated`),
 * son média, et la conversation de groupe que la ligne connaît par son type — la règle du fil (#23745) : l'écran
 * d'appel se remet au maillage dès son ouverture, sans attendre sa sonde.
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
        /** L'appel rejoignable de la ligne ; `null` quand la passerelle n'en sert aucun (ou un appel sans identifiant). */
        fun servedCall(conversation: ApiConversation): ConversationActiveCall? =
            conversation.activeCall?.takeIf { it.id.isNotBlank() }

        /** La demande de la ligne — `null` quand aucun appel n'y est en cours. */
        fun of(conversation: ApiConversation, currentUserId: String?): ConversationRowJoinRequest? {
            val call = servedCall(conversation) ?: return null
            val isGroup = GroupCallEvidence.fromConversationType(conversation.type)
            val title = conversation.displayTitle(currentUserId)
            return ConversationRowJoinRequest(
                callId = call.id,
                conversationId = conversation.id,
                callerName = title,
                callerId = if (isGroup) "" else conversation.otherParticipantUserId(currentUserId).orEmpty(),
                isVideo = call.kind == VIDEO_KIND,
                isGroupConversation = isGroup,
                groupTitle = title.takeIf { isGroup },
            )
        }

        private const val VIDEO_KIND = "video"
    }
}
