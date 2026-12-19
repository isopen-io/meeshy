package me.meeshy.app.conversations

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ConversationFilter
import org.junit.Test

class NewcomerSuggestionBandTest {

    private fun state(count: Int) = ConversationListUiState(
        conversations = (1..count).map { ApiConversation(id = "c$it") },
        showSkeleton = false,
    )

    private fun eligible(state: ConversationListUiState, content: ConversationListContent = ConversationListContent.of(state)) =
        NewcomerSuggestionBand.isEligible(state, content)

    @Test
    fun `a populated list of ten conversations or fewer is a newcomer's`() {
        assertThat(eligible(state(1))).isTrue()
        assertThat(eligible(state(10))).isTrue()
    }

    @Test
    fun `an eleventh conversation ends the newcomer band`() {
        assertThat(eligible(state(11))).isFalse()
    }

    @Test
    fun `an empty account keeps the band, under its call to action`() {
        val empty = state(0)

        assertThat(ConversationListContent.of(empty)).isEqualTo(ConversationListContent.ColdEmpty)
        assertThat(eligible(empty)).isTrue()
    }

    @Test
    fun `a search or a filter never shows the band - a short result is not a short account`() {
        assertThat(eligible(state(3).copy(searchText = "zo"))).isFalse()
        assertThat(eligible(state(3).copy(selectedFilters = setOf(ConversationFilter.UNREAD)))).isFalse()
    }

    @Test
    fun `a skeleton or an error never shows the band`() {
        val cold = ConversationListUiState()
        val failed = ConversationListUiState(showSkeleton = false, errorMessage = "offline")

        assertThat(eligible(cold)).isFalse()
        assertThat(eligible(failed)).isFalse()
    }
}
