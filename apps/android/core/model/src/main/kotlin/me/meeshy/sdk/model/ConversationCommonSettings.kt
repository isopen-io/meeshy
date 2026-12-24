package me.meeshy.sdk.model

import java.util.Locale
import me.meeshy.sdk.model.relation.RelationLevel

/**
 * QUI RÈGLE CE QUI EST COMMUN à une conversation : la durée de vie des messages (#26334) et le fond commun (#26356).
 * Miroir de `packages/shared/utils/conversation-common-settings.ts`, qui fait foi ; la passerelle refuse par la même loi,
 * l'application n'offre un réglage qu'à qui peut le changer.
 *
 * En privé, les DEUX personnes, sauf si l'une a bloqué l'autre ; ailleurs, le créateur et les administrateurs ; jamais sur
 * la conversation globale ni sur un type inconnu.
 */
object ConversationCommonSettings {

    /** Les rôles arrivent tels que servis ; [peerLevel] est le niveau EFFECTIF entre les deux personnes d'un privé. */
    data class Reader(
        val conversationType: String?,
        val conversationRole: String?,
        val platformRole: String?,
        val isLivingMember: Boolean,
        val blocked: Boolean,
        val encryptionMode: String? = null,
        val peerLevel: String? = null,
    )

    /** [CATALOG] : les modèles et les couleurs. [ALL] : une image ou une vidéo aussi. */
    enum class BackgroundScope { NONE, CATALOG, ALL }

    private val RANKED_TYPES: Set<String> = setOf("group", "public", "broadcast")
    private const val END_TO_END = "e2ee"

    fun mayChange(reader: Reader): Boolean = when {
        !reader.isLivingMember -> false
        reader.conversationType == DIRECT_CONVERSATION_TYPE -> !reader.blocked
        else -> reader.conversationType in RANKED_TYPES && rankOf(reader) >= MemberRole.ADMIN.level
    }

    /** Un fichier s'impose à l'écran des autres : en privé il demande d'être Amis ; chiffré de bout en bout, aucun. */
    fun sharedBackgroundScope(reader: Reader): BackgroundScope = when {
        !mayChange(reader) -> BackgroundScope.NONE
        reader.encryptionMode?.lowercase(Locale.ROOT) == END_TO_END -> BackgroundScope.CATALOG
        reader.conversationType == DIRECT_CONVERSATION_TYPE && RelationLevel.of(reader.peerLevel) < RelationLevel.FRIEND -> BackgroundScope.CATALOG
        else -> BackgroundScope.ALL
    }

    /** `actorRoleLevel` : un rôle de plateforme privilégié vaut le créateur, mais seulement à qui a un rang ici. */
    private fun rankOf(reader: Reader): Int {
        val role = reader.conversationRole ?: return 0
        if (PlatformRole.exact(reader.platformRole)?.moderatesContent == true) return MemberRole.CREATOR.level
        return ConversationViewerAuthority.exactMemberRole(role.lowercase(Locale.ROOT))?.level ?: 0
    }
}
