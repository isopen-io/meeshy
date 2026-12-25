package me.meeshy.sdk.model.conversationsettings

import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ConversationCommonSettings
import me.meeshy.sdk.model.ConversationCommonSettings.BackgroundScope
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.MemberRole
import me.meeshy.sdk.model.conversationlist.ConversationRowMenuCapabilities
import me.meeshy.sdk.model.isActiveMember
import me.meeshy.sdk.model.isDirect
import me.meeshy.sdk.model.relation.RelationLevel

/**
 * Ce que le lecteur CHANGE sur la face commune de la page « Réglages » (planche, loi 12) ; tout le reste se lit à la même
 * place, sans chevron ni interrupteur. Chaque verdict projette une loi existante, celle que la passerelle applique
 * (`conversationUpdateRights.ts`) : titre, description et images dès modérateur, permissions dès administrateur.
 */
data class ConversationSettingsRights(
    val details: Boolean,
    val permissions: Boolean,
    val lifetime: Boolean,
    val sharedBackground: BackgroundScope,
    /** « Supprimer pour tous » : la page ne le montre qu'au créateur. */
    val deleteForAll: Boolean,
) {
    companion object {
        val READ_ONLY = ConversationSettingsRights(
            details = false,
            permissions = false,
            lifetime = false,
            sharedBackground = BackgroundScope.NONE,
            deleteForAll = false,
        )

        /** [peerBlocked] : l'une des deux personnes d'un privé a bloqué l'autre ; [peerLevel] : leur niveau commun. */
        fun of(
            conversation: ApiConversation,
            currentUser: MeeshyUser?,
            peerBlocked: Boolean,
            peerLevel: RelationLevel?,
        ): ConversationSettingsRights {
            if (currentUser == null) return READ_ONLY
            val role = conversation.currentUserRole ?: conversation.participants.firstOrNull { it.userId == currentUser.id }?.role
            val capabilities = ConversationRowMenuCapabilities.forViewer(conversation, currentUser)
            val reader = ConversationCommonSettings.Reader(
                conversationType = conversation.type,
                conversationRole = role,
                platformRole = currentUser.role,
                isLivingMember = conversation.isActiveMember(currentUser.id),
                blocked = peerBlocked,
                encryptionMode = conversation.encryptionMode,
                peerLevel = peerLevel?.wire,
            )
            val common = ConversationCommonSettings.mayChange(reader)
            return ConversationSettingsRights(
                details = capabilities.rename,
                permissions = common && !conversation.isDirect,
                lifetime = common,
                sharedBackground = ConversationCommonSettings.sharedBackgroundScope(reader),
                deleteForAll = capabilities.deleteForAll && role?.let(MemberRole::from) == MemberRole.CREATOR,
            )
        }
    }
}
