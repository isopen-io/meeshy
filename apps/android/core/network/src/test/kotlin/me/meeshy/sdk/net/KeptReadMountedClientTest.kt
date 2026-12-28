package me.meeshy.sdk.net

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.runBlocking
import me.meeshy.sdk.model.ApiPost
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.Test
import java.util.Base64
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Les lectures gardées (#26655) dans le client RÉEL : le socle de [MeeshyApi.create], son authentification, son
 * renouvellement de jeton et son décodeur, plus la contribution de [KeptReadModule], devant une passerelle qui juge le jeton
 * et le validateur de chaque lecture.
 */
class KeptReadMountedClientTest {

    /** `GET /posts/feed` telle que `conditionalGetOnSend` la sert, et `POST /auth/refresh`, sur dev comme en production. */
    private class Gateway : Dispatcher() {
        val feedStatuses = CopyOnWriteArrayList<Int>()
        val feedValidators = CopyOnWriteArrayList<String?>()

        @Volatile
        var accepted: String = sessionToken("u1", issuedAt = 1)

        override fun dispatch(request: RecordedRequest): MockResponse = when (request.path?.substringBefore('?')) {
            "/api/v1/posts/feed" -> feed(request).also { feedStatuses += it.status.split(' ')[1].toInt() }
            "/api/v1/auth/refresh" -> renewed()
            else -> MockResponse().setResponseCode(404)
        }

        private fun feed(request: RecordedRequest): MockResponse {
            feedValidators += request.getHeader("If-None-Match")
            if (request.getHeader("Authorization") != "Bearer $accepted") {
                return json("""{"success":false,"error":"Invalid JWT token","message":"Invalid JWT token","code":"UNAUTHORIZED"}""").setResponseCode(401)
            }
            if (request.getHeader("If-None-Match") == FEED_ETAG) return MockResponse().setResponseCode(304).setHeader("ETag", FEED_ETAG)
            return json(FEED).setHeader("ETag", FEED_ETAG).setHeader("Cache-Control", "private, no-cache")
        }

        private fun renewed(): MockResponse {
            accepted = sessionToken("u1", issuedAt = 2)
            return json("""{"success":true,"data":{"user":{"id":"u1","username":"alice"},"token":"$accepted","sessionToken":"s-1","expiresIn":3600}}""")
        }

        private fun json(body: String): MockResponse = MockResponse().setHeader("Content-Type", "application/json; charset=utf-8").setBody(body)
    }

    private fun reading(block: suspend (gateway: Gateway, store: InMemoryTokenStore, memory: KeptReadMemory, feed: suspend () -> List<ApiPost>?) -> Unit) {
        val gateway = Gateway()
        val server = MockWebServer().apply { dispatcher = gateway; start() }
        try {
            val store = InMemoryTokenStore(jwt = gateway.accepted, sessionToken = "s-1", userId = "u1")
            val memory = KeptReadModule.providesKeptReadMemory()
            val api = MeeshyApi.create(
                MeeshyConfig(apiBaseUrl = server.url("/api/v1/").toString(), socketUrl = "x"),
                store,
                extraContributors = listOf(KeptReadModule.providesKeptReadContributor(memory) { KeptReadShelf.NONE }),
            )
            runBlocking { block(gateway, store, memory) { api.posts.getFeed(limit = 30).data } }
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun `renewing the token costs the feed no second download`() = reading { gateway, store, _, feed ->
        val first = feed()
        gateway.accepted = "revoked"

        val renewed = feed()
        val after = feed()

        assertThat(store.jwt).isEqualTo(sessionToken("u1", issuedAt = 2))
        assertThat(gateway.feedStatuses).containsExactly(200, 401, 304, 304).inOrder()
        assertThat(first?.single()?.content).isEqualTo("Bonjour à tous")
        assertThat(renewed).isEqualTo(first)
        assertThat(after).isEqualTo(first)
    }

    @Test
    fun `the feed is read in full again once the account has closed`() = reading { gateway, store, memory, feed ->
        val first = feed()
        val kept = store.jwt
        store.clear()
        memory.clear()

        store.jwt = kept
        store.userId = "u1"
        val back = feed()

        assertThat(gateway.feedValidators).containsExactly(null, null)
        assertThat(gateway.feedStatuses).containsExactly(200, 200)
        assertThat(back).isEqualTo(first)
    }

    private companion object {
        const val FEED_ETAG = "\"4a0f1c\""
        const val FEED = """{"success":true,"data":[{"id":"65f0c0ffee65f0c0ffee65f0","type":"POST","visibility":"PUBLIC",
"content":"Bonjour à tous","originalLanguage":"fr","createdAt":"2026-12-24T08:00:00.000Z","updatedAt":"2026-12-24T08:00:00.000Z",
"author":{"id":"u2","username":"bob","displayName":"Bob","avatar":null},"likeCount":2,"commentCount":1,"repostCount":0,"viewCount":9,
"bookmarkCount":0,"shareCount":0,"reactionSummary":{"❤️":2},"isPinned":false,"isEdited":false,"media":[],"translations":{}}],
"pagination":{"limit":30,"hasMore":false,"nextCursor":null}}"""

        /** La charge de `signSessionToken` (`session-jwt.ts`), la même sur la passerelle de production. */
        fun sessionToken(userId: String, issuedAt: Long): String {
            val claims = """{"userId":"$userId","username":"$userId","role":"USER","sid":"s1","gen":0,"iat":$issuedAt,"exp":4102444800}"""
            return "h." + Base64.getUrlEncoder().withoutPadding().encodeToString(claims.toByteArray()) + ".s"
        }
    }
}
