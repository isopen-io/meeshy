package me.meeshy.sdk.model.friend

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import org.junit.Test

class FriendSuggestionTest {

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        explicitNulls = false
        coerceInputValues = true
    }

    private fun suggestion(id: String, vararg reasons: FriendSuggestionReasonWire) =
        FriendSuggestion(id = id, username = id, displayName = id.uppercase(), reasons = reasons.toList())

    private fun wire(kind: String, count: Int? = null, communityName: String? = null, languages: List<String>? = null) =
        FriendSuggestionReasonWire(kind, count, communityName, languages)

    @Test
    fun `the daily payload decodes every known reason in the served order`() {
        val payload = json.decodeFromString<FriendSuggestionsPayload>(
            """
            {"day":"2026-12-02","dailyLimit":6,"refreshesAt":"2026-12-03T00:00:00.000Z","suggestions":[
              {"id":"u1","username":"zoe","displayName":"Zoé","avatarUrl":null,"reasons":[
                {"kind":"in-your-contacts"},{"kind":"has-you-in-contacts"},{"kind":"mutual-friends","count":3},
                {"kind":"in-a-friends-contacts","count":2},
                {"kind":"shared-community","count":1,"communityName":"Polyglottes"},
                {"kind":"shared-language","languages":["fr","en"]}]},
              {"id":"u2","username":"amy","displayName":"Amy","avatarUrl":"https://cdn/a.png","reasons":[{"kind":"mutual-friends","count":1}]}
            ]}
            """.trimIndent(),
        )

        assertThat(payload.day).isEqualTo("2026-12-02")
        assertThat(payload.dailyLimit).isEqualTo(6)
        assertThat(payload.suggestions.map { it.id }).containsExactly("u1", "u2").inOrder()
        assertThat(payload.suggestions[0].reasons.mapNotNull { it.toReason() }).containsExactly(
            FriendSuggestionReason.InYourContacts,
            FriendSuggestionReason.HasYouInContacts,
            FriendSuggestionReason.MutualFriends(3),
            FriendSuggestionReason.InAFriendsContacts(2),
            FriendSuggestionReason.SharedCommunity(1, "Polyglottes"),
            FriendSuggestionReason.SharedLanguage(listOf("fr", "en")),
        ).inOrder()
        assertThat(payload.suggestions[1].avatarUrl).isEqualTo("https://cdn/a.png")
    }

    @Test
    fun `an unknown kind and unknown fields are ignored without failing the list`() {
        val payload = json.decodeFromString<FriendSuggestionsPayload>(
            """
            {"day":"2026-12-02","dailyLimit":2,"refreshesAt":"x","later":true,"suggestions":[
              {"id":"u1","username":"zoe","displayName":"Zoé","avatarUrl":null,"score":0.9,"reasons":[
                {"kind":"same-school","school":"Lycée"},{"kind":"shared-language","languages":["fr"],"weight":2}]}
            ]}
            """.trimIndent(),
        )

        val only = payload.suggestions.single()
        assertThat(only.reasons.mapNotNull { it.toReason() }).containsExactly(FriendSuggestionReason.SharedLanguage(listOf("fr")))
        assertThat(only.primaryReason).isEqualTo(FriendSuggestionReason.SharedLanguage(listOf("fr")))
    }

    @Test
    fun `a suggestion whose reasons are all unknown has no primary reason`() {
        assertThat(suggestion("u1", wire("same-school")).primaryReason).isNull()
        assertThat(suggestion("u1").primaryReason).isNull()
    }

    @Test
    fun `a known kind missing its required field reads as no reason`() {
        assertThat(wire("mutual-friends").toReason()).isNull()
        assertThat(wire("mutual-friends", count = 0).toReason()).isNull()
        assertThat(wire("in-a-friends-contacts").toReason()).isNull()
        assertThat(wire("shared-community").toReason()).isNull()
        assertThat(wire("shared-language", languages = emptyList()).toReason()).isNull()
        assertThat(wire("shared-community", count = 2, communityName = " ").toReason())
            .isEqualTo(FriendSuggestionReason.SharedCommunity(2, null))
    }

    @Test
    fun `the primary reason is the strongest whatever the served order`() {
        val weakestFirst = suggestion(
            "u1",
            wire("shared-language", languages = listOf("fr")),
            wire("shared-community", count = 1),
            wire("in-a-friends-contacts", count = 4),
            wire("mutual-friends", count = 2),
        )

        assertThat(weakestFirst.primaryReason).isEqualTo(FriendSuggestionReason.MutualFriends(2))
    }

    @Test
    fun `a friend's contacts ranks after mutual friends and before a shared community`() {
        val withoutMutual = suggestion("u1", wire("shared-community", count = 1), wire("in-a-friends-contacts", count = 4))

        assertThat(withoutMutual.primaryReason).isEqualTo(FriendSuggestionReason.InAFriendsContacts(4))
        assertThat(
            listOf(
                FriendSuggestionReason.InYourContacts,
                FriendSuggestionReason.HasYouInContacts,
                FriendSuggestionReason.MutualFriends(1),
                FriendSuggestionReason.InAFriendsContacts(1),
                FriendSuggestionReason.SharedCommunity(1, null),
                FriendSuggestionReason.SharedLanguage(listOf("fr")),
            ).map { it.strength },
        ).isInStrictOrder()
    }

    @Test
    fun `the address book outranks every other reason`() {
        val both = suggestion("u1", wire("mutual-friends", count = 9), wire("has-you-in-contacts"), wire("in-your-contacts"))

        assertThat(both.primaryReason).isEqualTo(FriendSuggestionReason.InYourContacts)
    }

    @Test
    fun `the resolved name falls back from the public name to the handle`() {
        assertThat(FriendSuggestion(id = "u", username = "zoe", displayName = "Zoé").resolvedName).isEqualTo("Zoé")
        assertThat(FriendSuggestion(id = "u", username = "zoe", displayName = " ").resolvedName).isEqualTo("zoe")
        assertThat(FriendSuggestion(id = "u").resolvedName).isEqualTo("?")
    }

    @Test
    fun `the Friends badge shows the pending received requests, capped, and nothing at zero`() {
        assertThat(FriendRequestsBadge.text(0)).isNull()
        assertThat(FriendRequestsBadge.text(-2)).isNull()
        assertThat(FriendRequestsBadge.text(3)).isEqualTo("3")
        assertThat(FriendRequestsBadge.text(99)).isEqualTo("99")
        assertThat(FriendRequestsBadge.text(100)).isEqualTo("99+")
    }

    @Test
    fun `the strip is for a newcomer only - ten conversations or fewer`() {
        assertThat(FriendSuggestionStrip.isNewcomer(0)).isTrue()
        assertThat(FriendSuggestionStrip.isNewcomer(10)).isTrue()
        assertThat(FriendSuggestionStrip.isNewcomer(11)).isFalse()
    }

    @Test
    fun `cards keep the served order and drop dismissed, befriended and incoming people`() {
        val served = listOf(suggestion("zoe"), suggestion("amy"), suggestion("mike"), suggestion("lea"), suggestion("tom"))
        val statuses = mapOf(
            "amy" to FriendshipStatus.Friend,
            "mike" to FriendshipStatus.PendingSent("r1"),
            "lea" to FriendshipStatus.PendingReceived("r2"),
        )

        val cards = FriendSuggestionStrip.cards(served, dismissedIds = setOf("tom")) { statuses[it] ?: FriendshipStatus.None }

        assertThat(cards.map { it.suggestion.id to it.state }).containsExactly(
            "zoe" to FriendSuggestionStrip.CardState.Addable,
            "mike" to FriendSuggestionStrip.CardState.Pending,
        ).inOrder()
    }

    @Test
    fun `the strip is absent when there is nobody to show or the reader is established`() {
        val cards = FriendSuggestionStrip.cards(listOf(suggestion("zoe")), emptySet()) { FriendshipStatus.None }

        assertThat(FriendSuggestionStrip.shows(conversationCount = 3, cards = cards)).isTrue()
        assertThat(FriendSuggestionStrip.shows(conversationCount = 3, cards = emptyList())).isFalse()
        assertThat(FriendSuggestionStrip.shows(conversationCount = 11, cards = cards)).isFalse()
    }
}
