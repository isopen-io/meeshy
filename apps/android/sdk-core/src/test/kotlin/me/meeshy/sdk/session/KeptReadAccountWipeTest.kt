package me.meeshy.sdk.session

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.runBlocking
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.KeptReadMemory
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.MeeshyConfig
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Test
import java.util.Base64

/**
 * Fermer le compte fait partir ses lectures gardées (#26655) : après la purge que `SessionTeardown.wipe` joue sur chaque
 * [PerAccountCache], le même compte qui revient ne présente plus aucun validateur, et relit son fil en entier.
 */
class KeptReadAccountWipeTest {

    private val session = "h." + Base64.getUrlEncoder().withoutPadding()
        .encodeToString("""{"userId":"u1","username":"alice","role":"USER","iat":1,"exp":4102444800}""".toByteArray()) + ".s"

    private fun page(): MockResponse = MockResponse()
        .setHeader("Content-Type", "application/json; charset=utf-8")
        .setHeader("ETag", "\"feed-1\"")
        .setBody("""{"success":true,"data":[{"id":"65f0c0ffee65f0c0ffee65f0","type":"POST","content":"Bonjour"}],"pagination":{"limit":30,"hasMore":false,"nextCursor":null}}""")

    @Test
    fun `the feed of a closed account is asked again without a validator`() {
        val server = MockWebServer().apply {
            enqueue(page())
            enqueue(MockResponse().setResponseCode(304).setHeader("ETag", "\"feed-1\""))
            enqueue(page())
            start()
        }
        try {
            val memory = KeptReadMemory()
            val api = MeeshyApi.create(
                MeeshyConfig(apiBaseUrl = server.url("/api/v1/").toString(), socketUrl = "x"),
                InMemoryTokenStore(jwt = session, sessionToken = "s-1", userId = "u1"),
                extraContributors = listOf(memory.contributor()),
            )

            val contents = runBlocking {
                val reads = listOf(api.posts.getFeed(limit = 30), api.posts.getFeed(limit = 30))
                KeptReadAccountCacheModule.provideKeptReadAccountCache(memory).clear()
                (reads + api.posts.getFeed(limit = 30)).map { it.data?.single()?.content }
            }

            assertThat(contents).containsExactly("Bonjour", "Bonjour", "Bonjour")
            assertThat(List(3) { server.takeRequest().getHeader("If-None-Match") }).containsExactly(null, "\"feed-1\"", null).inOrder()
        } finally {
            server.shutdown()
        }
    }
}
