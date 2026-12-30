package me.meeshy.sdk.model.conversationlist

import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ConversationFilter
import me.meeshy.sdk.model.lock.ConversationShelter

/** Ce que la liste range à part, au-dessus de World (#26785, miroir iOS), dans l'ordre où les tirages le montrent. */
public enum class ConversationShelf {
    ARCHIVES, PROTECTED, KERNEL;

    public companion object {
        /** Celle que la liste montre en ce moment. */
        public fun open(scope: ConversationListScope, filters: Set<ConversationFilter>): ConversationShelf? = when {
            scope.showsProtected -> PROTECTED
            ConversationFilterComposition.includesArchived(filters) -> ARCHIVES
            else -> null
        }

        /** Celle qui n'a rien à montrer quand la liste est vide. Un filtre de plus peut suffire à tout écarter : il ne le dit pas. */
        public fun emptied(scope: ConversationListScope, filters: Set<ConversationFilter>): ConversationShelf? {
            val unfiltered =
                if (scope.showsProtected) ConversationFilterComposition.isNeutral(filters) else filters == setOf(ConversationFilter.ARCHIVED)
            return if (unfiltered) open(scope, filters) else null
        }
    }
}

/**
 * Ce que la liste a le droit de lister : un chat protégé n'y paraît que dans « Chats protégés », un chat rangé dans le Kernel
 * n'y paraît jamais. La recherche de la liste suit la même loi.
 */
public data class ConversationListScope(
    val shelter: ConversationShelter = ConversationShelter(),
    val showsProtected: Boolean = false,
) {
    public fun admits(conversationId: String): Boolean =
        !shelter.isInKernel(conversationId) && (conversationId in shelter.protectedIds) == showsProtected

    /** Archivés, hors de ce qui est rangé ailleurs. */
    public fun archivedCount(conversations: List<ApiConversation>): Int = conversations.count {
        val prefs = it.resolvedPreferences
        prefs?.isArchived == true && prefs.deletedForUserAt == null && !shelter.isPutAway(it.id)
    }

    public fun protectedUnread(conversations: List<ApiConversation>): Int =
        conversations.filter { it.id in shelter.protectedIds }.sumOf { it.unreadCount }
}
