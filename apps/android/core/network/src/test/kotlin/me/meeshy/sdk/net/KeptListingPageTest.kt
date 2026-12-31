package me.meeshy.sdk.net

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.runBlocking
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiResponse
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.Test
import java.util.Base64
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger

/**
 * Les pages de fil que la passerelle nomme d'un identifiant tiré au hasard (#26655) : un mot-dièse, « À proximité », une
 * communauté. Lues par le client RÉEL et son décodeur, parce que c'est `meta.feedRequestId` DÉCODÉ que l'impression d'une
 * carte recopie : relue inchangée, une page garde ses publications et prend l'identifiant de SA lecture.
 */
class KeptListingPageTest {

    /**
     * `sendListingPage` : l'identifiant, neuf à chaque lecture, voyage au corps et dans l'en-tête [header], et le validateur se
     * calcule sans lui. La passerelle de production ne pose pas l'en-tête et hache l'identifiant avec le corps.
     */
    private class Gateway(private val header: (id: String) -> String?) : Dispatcher() {
        val statuses = CopyOnWriteArrayList<Int>()
        val validators = CopyOnWriteArrayList<String?>()
        private val readings = AtomicInteger()

        @Volatile
        var content: String = "Bonjour #paris"

        override fun dispatch(request: RecordedRequest): MockResponse {
            val id = "fr_lecture-${readings.incrementAndGet()}"
            val named = header(id)
            val hashed = if (named.isNullOrEmpty()) content + id else content
            val etag = "\"${hashed.hashCode()}\""
            val validator = request.getHeader("If-None-Match")
            val answer = if (validator == etag) MockResponse().setResponseCode(304) else json(page(content, id))
            validators += validator
            statuses += answer.status.split(' ')[1].toInt()
            return answer.setHeader("ETag", etag).setHeader("Cache-Control", "private, no-cache")
                .apply { named?.let { setHeader("X-Feed-Request-Id", it) } }
        }

        private fun json(body: String): MockResponse = MockResponse().setHeader("Content-Type", "application/json; charset=utf-8").setBody(body)
    }

    private fun reading(header: (id: String) -> String? = { it }, block: suspend (gateway: Gateway, store: InMemoryTokenStore, api: MeeshyApi) -> Unit) {
        val gateway = Gateway(header)
        val server = MockWebServer().apply { dispatcher = gateway; start() }
        try {
            val store = InMemoryTokenStore(jwt = sessionToken("u1"), sessionToken = "s-1", userId = "u1")
            val api = MeeshyApi.create(
                MeeshyConfig(apiBaseUrl = server.url("/api/v1/").toString(), socketUrl = "x"),
                store,
                extraContributors = listOf(KeptReadModule.providesKeptReadContributor(KeptReadModule.providesKeptReadMemory()) { KeptReadShelf.NONE }),
            )
            runBlocking { block(gateway, store, api) }
        } finally {
            server.shutdown()
        }
    }

    private fun ApiResponse<List<ApiPost>>.read(): Pair<String?, String?> = meta?.feedRequestId to data?.single()?.content

    @Test
    fun `an unchanged listing costs a 304 and answers under the identifier of its own reading`() = reading { gateway, _, api ->
        val pages = List(3) { api.posts.getByHashtag("paris", limit = 20) }

        assertThat(gateway.statuses).containsExactly(200, 304, 304).inOrder()
        assertThat(pages.map { it.read() }).containsExactly(
            "fr_lecture-1" to "Bonjour #paris", "fr_lecture-2" to "Bonjour #paris", "fr_lecture-3" to "Bonjour #paris",
        ).inOrder()
        assertThat(pages.map { it.data }.distinct()).hasSize(1)
        assertThat(pages.map { it.pagination?.nextCursor }.distinct()).containsExactly("20")
    }

    @Test
    fun `nearby, a community and a next page follow the same rule`() {
        LISTINGS.forEach { listing ->
            reading { gateway, _, api ->
                val pages = List(2) { listing(api) }

                assertThat(gateway.statuses).containsExactly(200, 304).inOrder()
                assertThat(pages.map { it.read().first }).containsExactly("fr_lecture-1", "fr_lecture-2").inOrder()
            }
        }
    }

    @Test
    fun `a changed listing answers its new page, then that one is the one kept`() = reading { gateway, _, api ->
        api.posts.getByHashtag("paris")
        gateway.content = "Salut #paris"

        val pages = List(2) { api.posts.getByHashtag("paris") }

        assertThat(gateway.statuses).containsExactly(200, 200, 304).inOrder()
        assertThat(pages.map { it.read() }).containsExactly("fr_lecture-2" to "Salut #paris", "fr_lecture-3" to "Salut #paris").inOrder()
    }

    @Test
    fun `a listing whose identifier is hashed with it is read in full and never kept`() {
        val unnamed: List<(id: String) -> String?> = listOf({ null }, { "" })

        unnamed.forEach { header ->
            LISTINGS.forEach { listing ->
                reading(header) { gateway, _, api ->
                    val pages = List(2) { listing(api) }

                    assertThat(gateway.validators).containsExactly(null, null)
                    assertThat(gateway.statuses).containsExactly(200, 200)
                    assertThat(pages.map { it.read() }).containsExactly("fr_lecture-1" to "Bonjour #paris", "fr_lecture-2" to "Bonjour #paris").inOrder()
                }
            }
        }
    }

    @Test
    fun `the listing one account read never answers the next account`() = reading { gateway, store, api ->
        api.posts.getByHashtag("paris")
        store.jwt = sessionToken("u2")
        store.userId = "u2"

        val next = api.posts.getByHashtag("paris")

        assertThat(gateway.validators).containsExactly(null, null)
        assertThat(next.read()).isEqualTo("fr_lecture-2" to "Bonjour #paris")
    }

    private companion object {
        /** Les trois écrans dont la passerelle nomme les pages, et une page suivante. */
        val LISTINGS: List<suspend (MeeshyApi) -> ApiResponse<List<ApiPost>>> = listOf(
            { it.posts.getByHashtag("paris", limit = 20) },
            { it.posts.getByHashtag("paris", cursor = "20", limit = 20) },
            { it.posts.getNearby(lat = 48.8, lng = 2.3, radiusKm = 10.0, limit = 20) },
            { it.posts.getCommunityFeed(communityId = "65f0c0ffee65f0c0ffee65f1", limit = 20) },
        )

        /** `GET /posts/hashtag/:tag` telle que `sendListingPage` la sert : chaque élément avec sa source de classement. */
        fun page(content: String, id: String): String =
            """{"success":true,"data":[{"id":"65f0c0ffee65f0c0ffee65f0","type":"POST","visibility":"PUBLIC","content":"$content",""" +
                """"originalLanguage":"fr","createdAt":"2026-12-24T08:00:00.000Z","updatedAt":"2026-12-24T08:00:00.000Z",""" +
                """"author":{"id":"u3","username":"bob","displayName":"Bob","avatar":null},"likeCount":2,"commentCount":1,""" +
                """"reactionSummary":{"❤️":2},"media":[],"translations":{},"rankingSource":"hashtag"}],""" +
                """"pagination":{"limit":20,"hasMore":true,"nextCursor":"20"},"meta":{"feedRequestId":"$id"}}"""

        /** La charge de `signSessionToken` (`session-jwt.ts`), la même sur la passerelle de production. */
        fun sessionToken(userId: String): String {
            val claims = """{"userId":"$userId","username":"$userId","role":"USER","sid":"s1","gen":0,"iat":1,"exp":4102444800}"""
            return "h." + Base64.getUrlEncoder().withoutPadding().encodeToString(claims.toByteArray()) + ".s"
        }
    }
}
