package me.meeshy.sdk.model.conversationsettings

import java.util.Locale

/** « Qui peut écrire » — `Conversation.defaultWriteRole`, les valeurs de `WritePermissionLevel` (`packages/shared/types/role-types.ts`). */
enum class ConversationWriteRole(val wire: String) {
    EVERYONE("everyone"),
    MEMBERS("member"),
    MODERATORS("moderator"),
    ADMINS("admin"),
    CREATOR("creator"),
    ;

    companion object {
        /** Absent, tout le monde écrit ; une valeur que cette version ne connaît pas se lit la plus fermée, comme la loi d'écriture. */
        fun of(raw: String?): ConversationWriteRole {
            if (raw == null) return EVERYONE
            return entries.firstOrNull { it.wire == raw.lowercase(Locale.ROOT) } ?: CREATOR
        }

        /** Le mode annonce réserve l'écriture aux administrateurs, quel que soit le rôle réglé. */
        fun inForce(role: ConversationWriteRole, isAnnouncement: Boolean): ConversationWriteRole = if (isAnnouncement) ADMINS else role
    }
}
