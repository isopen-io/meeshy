package me.meeshy.sdk.net.api

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.friend.FriendSuggestionReason
import org.junit.Test

/** Les suggestions d'amis du jour (#21314) : la lecture et le geste « écarter », capturés au dernier maillon. */
class FriendSuggestionsEndpointTest {

    @Test
    fun `the daily suggestions are a GET on the directory address, without any query`() = runTest {
        val http = RecordingHttp(
            responseBody = """
                {"success":true,"data":{"day":"2026-12-02","dailyLimit":4,"refreshesAt":"2026-12-03T00:00:00.000Z","suggestions":[
                  {"id":"u1","username":"zoe","displayName":"Zoé","avatarUrl":null,
                   "reasons":[{"kind":"brand-new-kind"},{"kind":"mutual-friends","count":2}]}
                ]}}
            """.trimIndent(),
        )

        val response = http.serve(FriendApi::class.java).suggestions()

        assertThat(http.only.method).isEqualTo("GET")
        assertThat(http.only.path).isEqualTo("/api/v1/directory/suggestions")
        assertThat(http.only.query).isNull()
        val payload = response.data!!
        assertThat(payload.dailyLimit).isEqualTo(4)
        assertThat(payload.suggestions.single().primaryReason).isEqualTo(FriendSuggestionReason.MutualFriends(2))
    }

    @Test
    fun `dismissing a suggestion is a POST on that person's dismiss address`() = runTest {
        val http = RecordingHttp(responseBody = """{"success":true,"data":{"dismissed":true}}""")

        val response = http.serve(FriendApi::class.java).dismissSuggestion("u1")

        assertThat(http.only.method).isEqualTo("POST")
        assertThat(http.only.path).isEqualTo("/api/v1/directory/suggestions/u1/dismiss")
        assertThat(response.success).isTrue()
    }
}
