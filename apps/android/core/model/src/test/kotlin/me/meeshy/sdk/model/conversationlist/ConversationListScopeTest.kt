package me.meeshy.sdk.model.conversationlist

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiConversationPreferences
import me.meeshy.sdk.model.ConversationFilter
import me.meeshy.sdk.model.ConversationFilters
import me.meeshy.sdk.model.lock.ConversationShelter
import org.junit.Test

class ConversationListScopeTest {

    private fun conversation(id: String, unread: Int = 0, archived: Boolean = false, deleted: Boolean = false) = ApiConversation(
        id = id,
        type = "group",
        title = id,
        unreadCount = unread,
        preferences = ApiConversationPreferences(isArchived = archived, deletedForUserAt = "2026-12-29T00:00:00Z".takeIf { deleted }),
    )

    private val shelter = ConversationShelter(protectedIds = setOf("protege"), kernelIds = setOf("kernel"))
    private val ordinary = ConversationListScope(shelter)
    private val opened = ConversationListScope(shelter, showsProtected = true)
    private val everyone = listOf(conversation("libre"), conversation("protege", unread = 2), conversation("kernel", unread = 5))

    private fun listed(scope: ConversationListScope, search: String = "", filters: Set<ConversationFilter> = ConversationFilterComposition.neutral) =
        ConversationFilters.apply(everyone, filters, search, scope = scope).map { it.id }

    @Test
    fun `un chat protege et un chat du Kernel ne paraissent pas dans la liste`() {
        assertThat(listed(ordinary)).containsExactly("libre")
    }

    @Test
    fun `aucun filtre ni la recherche ne les rendent`() {
        assertThat(listed(ordinary, search = "protege")).isEmpty()
        assertThat(listed(ordinary, search = "kernel")).isEmpty()
        assertThat(listed(ordinary, filters = setOf(ConversationFilter.UNREAD))).isEmpty()
        assertThat(listed(ordinary, filters = setOf(ConversationFilter.PRIVATE))).containsExactly("libre")
    }

    @Test
    fun `chats proteges montre les siens et jamais ceux du Kernel`() {
        assertThat(listed(opened)).containsExactly("protege")
        assertThat(listed(opened, search = "kernel")).isEmpty()
    }

    @Test
    fun `chats proteges montre aussi ses archives et ses inactifs, qui n'ont pas d'autre place`() {
        val hidden = ConversationShelter(protectedIds = setOf("archive", "ferme", "efface"))
        val all = listOf(conversation("archive", archived = true), conversation("ferme").copy(isActive = false), conversation("efface", deleted = true))
        fun shown(scope: ConversationListScope, vararg filters: ConversationFilter) =
            ConversationFilters.apply(all, filters.toSet(), "", scope = scope).map { it.id }

        assertThat(shown(ConversationListScope(hidden, showsProtected = true))).containsExactly("archive", "ferme").inOrder()
        assertThat(shown(ConversationListScope(hidden), ConversationFilter.ARCHIVED)).isEmpty()
        assertThat(shown(ConversationListScope(), ConversationFilter.ARCHIVED)).containsExactly("archive")
    }

    @Test
    fun `le compte des archives ne trahit ni un chat protege ni un chat du Kernel`() {
        val archived = listOf("libre", "protege", "kernel").map { conversation(it, archived = true) } + conversation("efface", archived = true, deleted = true)

        assertThat(ordinary.archivedCount(archived)).isEqualTo(1)
    }

    @Test
    fun `les non-lus des chats proteges ne comptent pas ceux du Kernel`() {
        assertThat(ordinary.protectedUnread(everyone)).isEqualTo(2)
    }

    @Test
    fun `l'entree ouverte suit la liste montree`() {
        val archives = setOf(ConversationFilter.ARCHIVED)

        assertThat(ConversationShelf.open(ordinary, ConversationFilterComposition.neutral)).isNull()
        assertThat(ConversationShelf.open(ordinary, archives)).isEqualTo(ConversationShelf.ARCHIVES)
        assertThat(ConversationShelf.open(opened, archives)).isEqualTo(ConversationShelf.PROTECTED)
    }

    @Test
    fun `une entree vide ne le dit que sans autre filtre`() {
        assertThat(ConversationShelf.emptied(opened, ConversationFilterComposition.neutral)).isEqualTo(ConversationShelf.PROTECTED)
        assertThat(ConversationShelf.emptied(opened, setOf(ConversationFilter.UNREAD))).isNull()
        assertThat(ConversationShelf.emptied(ordinary, setOf(ConversationFilter.ARCHIVED))).isEqualTo(ConversationShelf.ARCHIVES)
        assertThat(ConversationShelf.emptied(ordinary, setOf(ConversationFilter.ARCHIVED, ConversationFilter.UNREAD))).isNull()
        assertThat(ConversationShelf.emptied(ordinary, ConversationFilterComposition.neutral)).isNull()
    }
}
