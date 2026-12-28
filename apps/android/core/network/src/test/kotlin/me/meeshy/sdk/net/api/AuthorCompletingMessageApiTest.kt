package me.meeshy.sdk.net.api

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.hydratingSender
import me.meeshy.sdk.model.identity.KnownPerson
import me.meeshy.sdk.model.identityRef
import me.meeshy.sdk.net.ConditionalResult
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

/** Une page de messages se lit sans répéter ses auteurs, et n'arrive jamais avec une personne vide (#23294). */
class AuthorCompletingMessageApiTest {

    private val server = MockWebServer()
    private val seen = mutableListOf<Pair<String, Boolean>>()

    @Before
    fun start() {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val reduced = "identity-ref-messages" in request.getHeader("X-Meeshy-Capabilities").orEmpty()
                seen += request.path.orEmpty().removePrefix("/api/v1/conversations/c/messages") to reduced
                if (request.getHeader("If-None-Match") == "\"kept\"") return MockResponse().setResponseCode(304)
                val names = if (reduced) "" else ""","username":"ana","displayName":"Ana""""
                return MockResponse().setHeader("ETag", "\"${if (reduced) "small" else "full"}\"").setBody(
                    """{"success":true,"data":[{"id":"m1","conversationId":"c","sender":{"id":"p","userId":"a","type":"user","identityVersion":"v"$names}}],
                    "cursorPagination":{"limit":1,"hasMore":true}}""",
                )
            }
        }
        server.start()
    }

    @After
    fun stop() = server.shutdown()

    private class Authors(private val known: Boolean = true, private val resolves: Boolean = true) : MessageAuthors {
        private val ana = KnownPerson(id = "a", name = "Ana", username = "ana", identityVersion = "v")
        override suspend fun announces() = known
        override suspend fun completed(messages: List<ApiMessage>) =
            if (resolves || messages.none { it.sender?.identityRef != null }) messages.map { m -> m.hydratingSender { ana.takeIf { a -> a.id == it } } } else null
    }

    private fun api(authors: MessageAuthors) = AuthorCompletingMessageApi.over(
        MeeshyApi.create(MeeshyConfig(apiBaseUrl = server.url("/api/v1/").toString(), socketUrl = "x"), InMemoryTokenStore(sessionToken = "s"), onSessionExpired = {}),
        authors,
    )

    @Test
    fun `chaque page annonce la reduction et arrive complete en une requete`() = runTest {
        val api = api(Authors())

        val after = api.listAfter("c", "t", 1)
        val names = listOf(
            api.list("c", limit = 1).data?.single()?.sender?.displayName,
            after.data.single().sender?.displayName,
            api.listWindowAround("c", "m1", 1).data.single().sender?.displayName,
        )

        assertThat(names).containsExactly("Ana", "Ana", "Ana")
        assertThat(after.cursorPagination?.hasMore).isTrue()
        assertThat(seen.map { it.second }).containsExactly(true, true, true)
    }

    @Test
    fun `la fenetre recente garde le validateur de ce qui a ete servi, et un 304 ne relit rien`() = runTest {
        val fresh = api(Authors()).listConditionalResult("c", null) as ConditionalResult.Fresh

        assertThat(fresh.data.single().sender?.name).isEqualTo("Ana")
        assertThat(fresh.etag).isEqualTo("\"small\"")
        assertThat(api(Authors()).listConditionalResult("c", "\"kept\"")).isEqualTo(ConditionalResult.NotModified)
        assertThat(seen).hasSize(2)
    }

    @Test
    fun `un auteur qui ne se resout pas fait relire la meme page entiere`() = runTest {
        val fresh = api(Authors(resolves = false)).listConditionalResult("c", null) as ConditionalResult.Fresh

        assertThat(fresh.data.single().sender?.name).isEqualTo("Ana")
        assertThat(fresh.etag).isEqualTo("\"full\"")
        assertThat(seen).containsExactly("" to true, "" to false).inOrder()
    }

    @Test
    fun `sans personne connue, ou pour un seul message, la page se demande entiere`() = runTest {
        api(Authors(known = false)).list("c")
        api(Authors()).listAround("c", "m1")

        assertThat(seen.map { it.second }).containsExactly(false, false)
    }
}
