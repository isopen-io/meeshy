package me.meeshy.sdk.net.api

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.model.hydratingAuthors
import me.meeshy.sdk.model.identity.KnownPerson
import me.meeshy.sdk.model.identityRef
import me.meeshy.sdk.model.people
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.MeeshyConfig
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Before
import org.junit.Test

/** Ce qui part et ce qui revient quand une page de publications ou de commentaires se lit sans répéter ses auteurs (#26655). */
class AuthorCompletingApisTest {

    private val server = MockWebServer()
    private val seen = mutableListOf<Pair<String, String>>()

    @Before
    fun start() {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val capabilities = request.getHeader("X-Meeshy-Capabilities").orEmpty()
                seen += request.path.orEmpty().removePrefix("/api/v1/") to capabilities
                val reduced = "identity-ref-" in capabilities
                val author = if (reduced) """{"id":"a","identityVersion":"v"}""" else """{"id":"a","identityVersion":"v","username":"ana","displayName":"Ana"}"""
                return MockResponse().setBody("""{"success":true,"data":[{"id":"x","author":$author}],"meta":{"feedRequestId":"r${seen.size}"}}""")
            }
        }
        server.start()
    }

    @After
    fun stop() = server.shutdown()

    private class Authors(private val known: Boolean, private val resolves: Boolean = true) : SurfaceAuthors {
        private val ana = KnownPerson(id = "a", name = "Ana", username = "ana", identityVersion = "v")
        override suspend fun announces() = known
        override suspend fun completed(posts: List<ApiPost>) =
            posts.takeIf { resolves || it.flatMap { p -> p.people }.none { a -> a.identityRef != null } }?.map { it.hydratingAuthors { ana } }
        override suspend fun completedComments(comments: List<ApiPostComment>) =
            comments.takeIf { resolves || it.flatMap { c -> c.people }.none { a -> a.identityRef != null } }?.map { it.hydratingAuthors { ana } }
    }

    private val api = lazy {
        MeeshyApi.create(MeeshyConfig(apiBaseUrl = server.url("/api/v1/").toString(), socketUrl = "x"), InMemoryTokenStore(sessionToken = "s"), onSessionExpired = {})
    }

    private fun posts(authors: SurfaceAuthors) = AuthorCompletingPostApi.over(api.value, authors)

    @Test
    fun `une page du fil annonce la reduction et arrive complete en une requete`() = runTest {
        val page = posts(Authors(known = true)).getFeed(limit = 20)

        assertThat(page.data?.single()?.author?.displayName).isEqualTo("Ana")
        assertThat(page.meta?.feedRequestId).isEqualTo("r1")
        assertThat(seen.single().first).isEqualTo("posts/feed?limit=20")
        assertThat(seen.single().second).contains("identity-ref-feed")
    }

    @Test
    fun `les commentaires, les stories et leurs reponses suivent la meme voie`() = runTest {
        val authors = Authors(known = true)
        val stories = AuthorCompletingStoryApi.over(api.value, authors)

        val names = listOf(
            posts(authors).getComments("p", replies = 3).data?.single()?.author?.displayName,
            posts(authors).getCommentReplies("p", "c").data?.single()?.author?.displayName,
            stories.list(updatedSince = "t").data?.single()?.author?.displayName,
            stories.comments("s").data?.single()?.author?.displayName,
        )

        assertThat(names).containsExactly("Ana", "Ana", "Ana", "Ana")
        assertThat(seen.map { it.first }).containsExactly(
            "posts/p/comments?replies=3", "posts/p/comments/c/replies", "posts/feed/stories?updatedSince=t", "posts/s/comments",
        ).inOrder()
        assertThat(seen.all { "identity-ref-comments" in it.second && "identity-ref-feed" in it.second }).isTrue()
    }

    @Test
    fun `une personne qui ne se resout pas fait relire la meme page entiere`() = runTest {
        val page = posts(Authors(known = true, resolves = false)).getFeed(cursor = "k")

        assertThat(page.data?.single()?.author?.displayName).isEqualTo("Ana")
        assertThat(seen.map { it.first }).containsExactly("posts/feed?cursor=k", "posts/feed?cursor=k")
        assertThat(seen.map { "identity-ref-feed" in it.second }).containsExactly(true, false).inOrder()
    }

    @Test
    fun `sans personne connue la page se demande entiere`() = runTest {
        posts(Authors(known = false)).getFeed()

        assertThat(seen.single().second).doesNotContain("identity-ref")
    }

    @Test
    fun `une liste de decouverte et une ecriture restent celles d'avant`() = runTest {
        val api = posts(Authors(known = true))
        api.getReels()
        api.getByHashtag("mer")

        assertThat(seen.none { "identity-ref" in it.second }).isTrue()
    }
}
