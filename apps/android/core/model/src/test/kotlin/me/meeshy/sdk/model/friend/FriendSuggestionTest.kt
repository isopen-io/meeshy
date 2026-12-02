package me.meeshy.sdk.model.friend

import com.google.common.truth.Truth.assertThat
import java.util.Locale
import kotlinx.serialization.encodeToString
import me.meeshy.sdk.model.PackOrigin
import me.meeshy.sdk.model.ServedProfileDecorItem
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
                {"kind":"in-a-friends-contacts","count":2},{"kind":"close-circle-chain"},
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
            FriendSuggestionReason.CloseCircleChain,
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
                FriendSuggestionReason.CloseCircleChain,
                FriendSuggestionReason.SharedCommunity(1, null),
                FriendSuggestionReason.SharedLanguage(listOf("fr")),
            ).map { it.strength },
        ).isInStrictOrder()
    }

    @Test
    fun `a chain of close circles ranks after a friend's contacts and before a shared community`() {
        val chained = suggestion("u1", wire("shared-language", languages = listOf("fr")), wire("shared-community", count = 3), wire("close-circle-chain"))
        val withFriendsContacts = suggestion("u1", wire("close-circle-chain"), wire("in-a-friends-contacts", count = 1))

        assertThat(chained.primaryReason).isEqualTo(FriendSuggestionReason.CloseCircleChain)
        assertThat(withFriendsContacts.primaryReason).isEqualTo(FriendSuggestionReason.InAFriendsContacts(1))
    }

    @Test
    fun `a suggestion decodes what its card draws - languages, country, banner, accent and decor`() {
        val served = json.decodeFromString<FriendSuggestion>(
            """
            {"id":"u1","username":"zoe","displayName":"Zoé","avatarUrl":"https://cdn/a.png",
             "reasons":[{"kind":"close-circle-chain"}],
             "languages":["fr","en","es"],"countryCode":"BR","bannerUrl":"https://cdn/b.jpg","accentColor":"#FF8800",
             "profileDecor":{"avatarRing":{"pack":"core","item":"aurora","origin":"builtin","contract":null},
                             "banner":null,
                             "bannerFrame":{"pack":"gold","item":"laurel","origin":"official","contract":"abc.json"}}}
            """.trimIndent(),
        )

        assertThat(served.languages).containsExactly("fr", "en", "es").inOrder()
        assertThat(served.countryCode).isEqualTo("BR")
        assertThat(served.bannerUrl).isEqualTo("https://cdn/b.jpg")
        assertThat(served.accentColor).isEqualTo("#FF8800")
        assertThat(served.avatarRing).isEqualTo(ServedProfileDecorItem("core", "aurora", PackOrigin.BUILTIN, null))
        assertThat(served.profileDecor?.banner).isNull()
        assertThat(served.profileDecor?.bannerFrame).isEqualTo(ServedProfileDecorItem("gold", "laurel", PackOrigin.OFFICIAL, "abc.json"))
    }

    @Test
    fun `a suggestion from an older gateway decodes with nothing to draw`() {
        val bare = json.decodeFromString<FriendSuggestion>("""{"id":"u1","username":"zoe","displayName":"Zoé","reasons":[]}""")
        val nulls = json.decodeFromString<FriendSuggestion>(
            """{"id":"u1","languages":null,"countryCode":null,"bannerUrl":null,"accentColor":null,"profileDecor":null}""",
        )

        listOf(bare, nulls).forEach { suggestion ->
            assertThat(suggestion.languages).isEmpty()
            assertThat(suggestion.countryCode).isNull()
            assertThat(suggestion.bannerUrl).isNull()
            assertThat(suggestion.accentColor).isNull()
            assertThat(suggestion.avatarRing).isNull()
            assertThat(suggestion.face).isEqualTo(FriendSuggestionFace())
        }
    }

    @Test
    fun `an unreadable decor never costs the suggestion`() {
        val served = json.decodeFromString<FriendSuggestion>(
            """{"id":"u1","username":"zoe","profileDecor":"broken","languages":["fr"]}""",
        )
        val halfBroken = json.decodeFromString<FriendSuggestion>(
            """{"id":"u2","profileDecor":{"avatarRing":{"pack":"core"},"banner":{"pack":"p","item":"i","origin":"later"}}}""",
        )

        assertThat(served.avatarRing).isNull()
        assertThat(served.languages).containsExactly("fr")
        assertThat(halfBroken.avatarRing).isNull()
        assertThat(halfBroken.profileDecor?.banner).isEqualTo(ServedProfileDecorItem("p", "i", PackOrigin.UNKNOWN, null))
    }

    @Test
    fun `a cached suggestion reads back as it was served`() {
        val served = FriendSuggestion(
            id = "u1",
            username = "zoe",
            displayName = "Zoé",
            reasons = listOf(wire("close-circle-chain")),
            languages = listOf("fr", "pt"),
            countryCode = "BR",
            bannerUrl = "https://cdn/b.jpg",
            accentColor = "#FF8800",
            profileDecor = me.meeshy.sdk.model.ServedProfileDecor(avatarRing = ServedProfileDecorItem("core", "aurora", PackOrigin.BUILTIN)),
        )

        assertThat(json.decodeFromString<FriendSuggestion>(json.encodeToString(served))).isEqualTo(served)
        assertThat(json.decodeFromString<FriendSuggestion>(json.encodeToString(suggestion("u2")))).isEqualTo(suggestion("u2"))
    }

    @Test
    fun `the face shows two languages at most and counts the rest`() {
        val face = FriendSuggestion(id = "u", languages = listOf(" FR ", "en", "fr", "", "es", "xx-unknown")).face

        assertThat(face.languages.map { it.code }).containsExactly("fr", "en").inOrder()
        assertThat(face.languages.map { it.badge }).containsExactly("🇫🇷", "🇬🇧").inOrder()
        assertThat(face.languages.first().spokenName).isEqualTo("Français")
        assertThat(face.moreLanguages).isEqualTo(2)
        assertThat(FriendSuggestion(id = "u", languages = listOf("fr", "en")).face.moreLanguages).isEqualTo(0)
    }

    @Test
    fun `a language outside the catalogue keeps its code as its badge`() {
        val face = FriendSuggestion(id = "u", languages = listOf("zz")).face

        assertThat(face.languages.single().info).isNull()
        assertThat(face.languages.single().badge).isEqualTo("ZZ")
    }

    @Test
    fun `the country flag shows only when a readable country is served`() {
        val abroad = FriendSuggestion(id = "u", countryCode = "br").face

        assertThat(abroad.countryCode).isEqualTo("BR")
        assertThat(abroad.countryFlag).isEqualTo("🇧🇷")
        assertThat(abroad.countryName(Locale.FRENCH)).isEqualTo("Brésil")
        assertThat(abroad.countryName(Locale.ENGLISH)).isEqualTo("Brazil")
        listOf(null, "", "BRA", "1", "é1").forEach { code ->
            val face = FriendSuggestion(id = "u", countryCode = code).face
            assertThat(face.countryFlag).isNull()
            assertThat(face.countryCode).isNull()
            assertThat(face.countryName(Locale.ENGLISH)).isNull()
        }
    }

    @Test
    fun `the served accent is kept only when it is a hex colour, and a blank banner is no banner`() {
        assertThat(FriendSuggestion(id = "u", accentColor = "#FF8800").face.accentHex).isEqualTo("#FF8800")
        assertThat(FriendSuggestion(id = "u", accentColor = " ff8800 ").face.accentHex).isEqualTo("ff8800")
        assertThat(FriendSuggestion(id = "u", accentColor = "orange").face.accentHex).isNull()
        assertThat(FriendSuggestion(id = "u", accentColor = "").face.accentHex).isNull()
        assertThat(FriendSuggestion(id = "u", bannerUrl = " ").face.bannerUrl).isNull()
        assertThat(FriendSuggestion(id = "u", bannerUrl = "https://cdn/b.jpg").face.bannerUrl).isEqualTo("https://cdn/b.jpg")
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
