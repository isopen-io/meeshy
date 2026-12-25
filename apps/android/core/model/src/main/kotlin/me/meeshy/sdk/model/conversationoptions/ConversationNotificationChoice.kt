package me.meeshy.sdk.model.conversationoptions

/**
 * « Notifications » en une ligne (planche « Pour moi ») : Toutes, Mentions, Aucune. Elle remplace le muet et « mentions
 * seulement », dont les deux préférences restent écrites telles quelles pour les versions qui les lisent.
 */
enum class ConversationNotificationChoice(val muted: Boolean, val mentionsOnly: Boolean) {
    ALL(muted = false, mentionsOnly = false),
    MENTIONS(muted = false, mentionsOnly = true),
    NONE(muted = true, mentionsOnly = false),
    ;

    companion object {
        fun of(values: ConversationOptionsValues): ConversationNotificationChoice = when {
            values.isMuted -> NONE
            values.mentionsOnly -> MENTIONS
            else -> ALL
        }

        /** Entre deux personnes, une mention ne trie rien ; un réglage déjà posé ailleurs reste pourtant montré. */
        fun offered(isDirect: Boolean, current: ConversationNotificationChoice): List<ConversationNotificationChoice> =
            entries.filter { it != MENTIONS || !isDirect || current == MENTIONS }
    }
}
