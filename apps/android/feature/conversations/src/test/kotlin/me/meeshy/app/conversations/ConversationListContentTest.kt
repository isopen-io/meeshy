package me.meeshy.app.conversations

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ConversationFilter
import me.meeshy.sdk.model.conversationlist.ConversationListScope
import me.meeshy.sdk.model.conversationlist.ConversationShelf
import org.junit.Test

/**
 * Empty-state decision (parity §B "Cold-start skeletons + error-with-retry empty
 * state"). The single source of truth for *which* region the conversation list
 * renders — asserted through the pure [ConversationListContent.of], never the
 * Composable glue. Cache-first (ARCHITECTURE.md §4): populated data always wins
 * over a stale skeleton flag.
 */
class ConversationListContentTest {

    private fun conv(id: String) = ApiConversation(id = id)

    private fun state(
        conversations: List<ApiConversation> = emptyList(),
        showSkeleton: Boolean = false,
        errorMessage: String? = null,
        selectedFilters: Set<ConversationFilter> = setOf(ConversationFilter.ALL),
        searchText: String = "",
    ) = ConversationListUiState(
        conversations = conversations,
        showSkeleton = showSkeleton,
        errorMessage = errorMessage,
        selectedFilters = selectedFilters,
        searchText = searchText,
    )

    @Test
    fun `data present renders the populated list`() {
        assertThat(ConversationListContent.of(state(conversations = listOf(conv("a")))))
            .isEqualTo(ConversationListContent.Populated)
    }

    @Test
    fun `cache-first — data present wins over a stale skeleton flag`() {
        val content = ConversationListContent.of(
            state(conversations = listOf(conv("a")), showSkeleton = true),
        )

        assertThat(content).isEqualTo(ConversationListContent.Populated)
    }

    @Test
    fun `cache-first — data present wins over a background sync error`() {
        val content = ConversationListContent.of(
            state(conversations = listOf(conv("a")), errorMessage = "offline"),
        )

        assertThat(content).isEqualTo(ConversationListContent.Populated)
    }

    @Test
    fun `cold empty cache while loading renders the skeleton`() {
        assertThat(ConversationListContent.of(state(showSkeleton = true)))
            .isEqualTo(ConversationListContent.Skeleton)
    }

    @Test
    fun `empty cache with a sync error renders the error carrying the message`() {
        val content = ConversationListContent.of(state(errorMessage = "network down"))

        assertThat(content).isEqualTo(ConversationListContent.Error("network down"))
    }

    @Test
    fun `skeleton takes precedence over a concurrent error`() {
        val content = ConversationListContent.of(state(showSkeleton = true, errorMessage = "boom"))

        assertThat(content).isEqualTo(ConversationListContent.Skeleton)
    }

    @Test
    fun `error takes precedence over an active filter narrowing to nothing`() {
        val content = ConversationListContent.of(
            state(errorMessage = "boom", selectedFilters = setOf(ConversationFilter.UNREAD)),
        )

        assertThat(content).isEqualTo(ConversationListContent.Error("boom"))
    }

    @Test
    fun `an empty shelf says its own words, a search inside it still says no results`() {
        val protected = ConversationListScope(showsProtected = true)

        assertThat(ConversationListContent.of(state(selectedFilters = setOf(ConversationFilter.ARCHIVED))))
            .isEqualTo(ConversationListContent.EmptyShelf(ConversationShelf.ARCHIVES))
        assertThat(ConversationListContent.of(state().copy(scope = protected)))
            .isEqualTo(ConversationListContent.EmptyShelf(ConversationShelf.PROTECTED))
        assertThat(ConversationListContent.of(state().copy(scope = protected, searchText = "Léa")))
            .isEqualTo(ConversationListContent.SearchNoResults)
    }

    @Test
    fun `active filter matching nothing renders the filtered-empty message`() {
        val content = ConversationListContent.of(state(selectedFilters = setOf(ConversationFilter.UNREAD)))

        assertThat(content).isEqualTo(ConversationListContent.FilteredEmpty)
    }

    @Test
    fun `a non-blank search matching nothing renders search-no-results, distinct from a filter`() {
        val content = ConversationListContent.of(state(searchText = "zzz"))

        assertThat(content).isEqualTo(ConversationListContent.SearchNoResults)
    }

    @Test
    fun `a blank search on the ALL filter is a cold-empty account, not filtered`() {
        val content = ConversationListContent.of(state(searchText = "   "))

        assertThat(content).isEqualTo(ConversationListContent.ColdEmpty)
    }

    @Test
    fun `an empty account with no filter and no error renders the cold-empty message`() {
        assertThat(ConversationListContent.of(state()))
            .isEqualTo(ConversationListContent.ColdEmpty)
    }

    @Test
    fun `search without results wins over an active filter`() {
        val content = ConversationListContent.of(
            state(searchText = "zzz", selectedFilters = setOf(ConversationFilter.UNREAD)),
        )

        assertThat(content).isEqualTo(ConversationListContent.SearchNoResults)
    }

    @Test
    fun `a corpus whose sections are not produced yet keeps the skeleton`() {
        val content = ConversationListContent.of(
            state(conversations = listOf(conv("a"))),
            sectionsAwaitCorpus = true,
        )

        assertThat(content).isEqualTo(ConversationListContent.Skeleton)
    }

    @Test
    fun `grouping awaits the corpus only when an empty grouping was made on an empty corpus`() {
        fun awaits(groupedIsEmpty: Boolean, last: Int, corpus: Int) =
            ConversationListContent.groupingAwaitsCorpus(groupedIsEmpty, last, corpus)

        assertThat(awaits(groupedIsEmpty = true, last = 0, corpus = 3)).isTrue()
        assertThat(awaits(groupedIsEmpty = true, last = 3, corpus = 3)).isFalse()
        assertThat(awaits(groupedIsEmpty = true, last = 0, corpus = 0)).isFalse()
        assertThat(awaits(groupedIsEmpty = false, last = 0, corpus = 3)).isFalse()
    }

    @Test
    fun `before the cache has answered the list shows the skeleton, never the empty account`() {
        assertThat(ConversationListContent.of(ConversationListUiState()))
            .isEqualTo(ConversationListContent.Skeleton)
    }
}
