package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class CommunityAdditionBudgetTest {

    @Test
    fun `seul un 429 qui porte le code du budget est un refus du budget`() {
        assertThat(CommunityAdditionBudget.isThrottled(httpStatus = 429, code = "COMMUNITY_ADDITION_BUDGET_EXCEEDED")).isTrue()
        assertThat(CommunityAdditionBudget.isThrottled(httpStatus = 429, code = null)).isFalse()
        assertThat(CommunityAdditionBudget.isThrottled(httpStatus = 429, code = "DAILY_COMMENT_LIMIT")).isFalse()
        assertThat(CommunityAdditionBudget.isThrottled(httpStatus = 400, code = "COMMUNITY_ADDITION_BUDGET_EXCEEDED")).isFalse()
        assertThat(CommunityAdditionBudget.isThrottled(httpStatus = null, code = "COMMUNITY_ADDITION_BUDGET_EXCEEDED")).isFalse()
    }

    @Test
    fun `un 409 du plafond qui porte son plafond se dit avec ce nombre`() {
        assertThat(CommunityAdditionBudget.refusalOf(httpStatus = 409, code = "COMMUNITY_ADDITION_TOO_MANY_ENTRANTS", limit = 30))
            .isEqualTo(CommunityAdditionBudget.Refusal.TooMany(limit = 30))
    }

    @Test
    fun `un 409 du plafond sans plafond lisible n'invente aucun nombre`() {
        assertThat(CommunityAdditionBudget.refusalOf(httpStatus = 409, code = "COMMUNITY_ADDITION_TOO_MANY_ENTRANTS", limit = null)).isNull()
    }

    @Test
    fun `le 429 du budget se dit comme un refus a reessayer plus tard`() {
        assertThat(CommunityAdditionBudget.refusalOf(httpStatus = 429, code = "COMMUNITY_ADDITION_BUDGET_EXCEEDED", limit = null))
            .isEqualTo(CommunityAdditionBudget.Refusal.Throttled)
    }

    @Test
    fun `un autre refus n'est pas un refus du budget d'ajouts`() {
        assertThat(CommunityAdditionBudget.refusalOf(httpStatus = 409, code = "CONVERSATION_IN_OTHER_COMMUNITY", limit = 30)).isNull()
        assertThat(CommunityAdditionBudget.refusalOf(httpStatus = 429, code = "COMMUNITY_ADDITION_TOO_MANY_ENTRANTS", limit = 30)).isNull()
        assertThat(CommunityAdditionBudget.refusalOf(httpStatus = 429, code = null, limit = null)).isNull()
        assertThat(CommunityAdditionBudget.refusalOf(httpStatus = null, code = "COMMUNITY_ADDITION_TOO_MANY_ENTRANTS", limit = 30)).isNull()
    }
}
