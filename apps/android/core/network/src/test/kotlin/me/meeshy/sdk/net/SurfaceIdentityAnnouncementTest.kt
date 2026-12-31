package me.meeshy.sdk.net

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.net.ClientCapabilities
import me.meeshy.sdk.model.net.ClientCapability
import me.meeshy.sdk.net.api.IdentityRefConversationListApi
import me.meeshy.sdk.net.api.PostApi
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Test

/**
 * #26651 — une capacité d'identités réduites ne part que sur la lecture qui l'annonce, à travers l'assemblage HTTP de
 * production : ni sur sa voisine, ni sur celle d'après, ni sur celle que la même coroutine relit sans l'annoncer.
 */
class SurfaceIdentityAnnouncementTest {

    private val server = MockWebServer().apply {
        dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse =
                MockResponse().setHeader("Content-Type", "application/json").setBody("""{"success":true,"data":[]}""")
        }
        start()
    }
    private val api = MeeshyApi.create(
        MeeshyConfig(apiBaseUrl = server.url("/api/v1/").toString(), socketUrl = "x"),
        InMemoryTokenStore(),
    )
    private val posts = api.service(PostApi::class.java)

    @After
    fun tearDown() = server.shutdown()

    private fun announced(): List<String> =
        server.takeRequest().getHeader(ClientCapabilities.HEADER_NAME).orEmpty().split(",").map { it.trim() }

    private fun surfaces(): List<String> = announced().filter { it.startsWith("identity-ref") }

    @Test
    fun `la lecture annonce sa surface en plus de ce que le client declare partout`() = runTest {
        announcing(ClientCapability.IDENTITY_REF_FEED) { posts.getFeed(null, 20) }

        assertThat(announced()).containsExactlyElementsIn(ClientCapabilities.declared.map { it.wire } + "identity-ref-feed")
    }

    @Test
    fun `une lecture que personne n'annonce ne demande aucune identite reduite`() = runTest {
        posts.getFeed(null, 20)

        assertThat(surfaces()).isEmpty()
    }

    @Test
    fun `l'annonce finit avec sa lecture`() = runTest {
        announcing(ClientCapability.IDENTITY_REF_COMMENTS) { posts.getComments("p1", null, 20) }
        posts.getComments("p1", null, 20)

        assertThat(surfaces()).containsExactly("identity-ref-comments")
        assertThat(surfaces()).isEmpty()
    }

    @Test
    fun `une lecture voisine de la meme coroutine ne prend pas l'annonce`() = runTest {
        listOf(
            async { announcing(ClientCapability.IDENTITY_REF_FEED) { posts.getFeed(null, 20) } },
            async { posts.getComments("p1", null, 20) },
        ).awaitAll()

        val served = List(2) { server.takeRequest() }.associate { request ->
            requireNotNull(request.requestUrl).encodedPath to request.getHeader(ClientCapabilities.HEADER_NAME).orEmpty()
        }
        assertThat(served.getValue("/api/v1/posts/feed")).contains("identity-ref-feed")
        assertThat(served.getValue("/api/v1/posts/p1/comments")).doesNotContain("identity-ref")
    }

    @Test
    fun `la liste des conversations n'annonce que la sienne`() = runTest {
        api.service(IdentityRefConversationListApi::class.java).list(0, 20, null)

        assertThat(surfaces()).containsExactly("identity-ref")
    }

    @Test
    fun `aucune des trois surfaces n'est declaree a toutes les requetes`() {
        val surfaces = setOf(
            ClientCapability.IDENTITY_REF_MESSAGES, ClientCapability.IDENTITY_REF_FEED, ClientCapability.IDENTITY_REF_COMMENTS,
        )

        assertThat(ClientCapabilities.declared.intersect(surfaces)).isEmpty()
    }
}
