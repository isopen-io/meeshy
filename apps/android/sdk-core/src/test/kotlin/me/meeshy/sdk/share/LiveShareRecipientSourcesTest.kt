package me.meeshy.sdk.share

import com.google.common.truth.Truth.assertThat
import io.mockk.mockk
import kotlinx.coroutines.runBlocking
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.KeptReadMemory
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.MeeshyConfig
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Test

/** La feuille de partage relit la première page à CHAQUE ouverture : quand rien n'a bougé, elle ne la retélécharge pas (#26651). */
class LiveShareRecipientSourcesTest {

    private val page = MockResponse()
        .setHeader("Content-Type", "application/json; charset=utf-8")
        .setHeader("ETag", "\"list-1\"")
        .setBody(
            """{"success":true,"data":[{"id":"65f0c0ffee65f0c0ffee65f1","type":"group","title":"Famille","participants":[]}],
"pagination":{"limit":50,"offset":0,"total":1,"hasMore":false}}""",
        )

    @Test
    fun `opening the share sheet again offers the same conversations for a 304`() {
        val server = MockWebServer().apply {
            enqueue(page)
            enqueue(MockResponse().setResponseCode(304).setHeader("ETag", "\"list-1\""))
            start()
        }
        try {
            val api = MeeshyApi.create(
                MeeshyConfig(apiBaseUrl = server.url("/api/v1/").toString(), socketUrl = "x"),
                InMemoryTokenStore(jwt = "jwt", sessionToken = null, userId = "u1"),
                extraContributors = listOf(KeptReadMemory().contributor()),
            )
            val sources = LiveShareRecipientSources(
                conversations = mockk(),
                conversationApi = api.conversations,
                friends = mockk(),
                communityCache = mockk(),
                communities = mockk(),
                userApi = mockk(),
                blocks = mockk(),
            )

            val opened = runBlocking { List(2) { sources.freshConversations()?.map { it.title } } }

            assertThat(opened).containsExactly(listOf("Famille"), listOf("Famille"))
            assertThat(List(2) { server.takeRequest().getHeader("If-None-Match") }).containsExactly(null, "\"list-1\"").inOrder()
        } finally {
            server.shutdown()
        }
    }
}
