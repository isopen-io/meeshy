package me.meeshy.sdk.net.api

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.hydratingSender
import me.meeshy.sdk.model.identity.KnownPerson
import me.meeshy.sdk.model.identityRef
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.MeeshyConfig
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Test

/** Les fenêtres jointes à la liste arrivent complètes, ou manquent (#26651, #23294). */
class AuthorCompletingSyncApiTest {

    private val server = MockWebServer().apply { start() }
    private val known = listOf("a", "b").associateWith { KnownPerson(id = it, name = "Nom $it", username = it, identityVersion = "v") }
    private var asked = 0

    private inner class Authors(private val announces: Boolean = true) : MessageAuthors {
        override suspend fun announces() = announces
        override suspend fun completed(messages: List<ApiMessage>): List<ApiMessage>? {
            asked += 1
            return messages.map { it.hydratingSender(known::get) }.takeIf { page -> page.none { it.sender?.identityRef != null } }
        }
    }

    private fun api(authors: MessageAuthors) = AuthorCompletingSyncApi.over(
        MeeshyApi.create(MeeshyConfig(apiBaseUrl = server.url("/api/v1/").toString(), socketUrl = "x"), InMemoryTokenStore(sessionToken = "s"), onSessionExpired = {}),
        authors,
    )

    private fun window(id: String, author: String) =
        """"$id":{"success":true,"etag":"w-$id","data":[{"id":"m-$id","conversationId":"$id","sender":{"id":"p","userId":"$author","type":"user","identityVersion":"v"}}]}"""

    private fun serve(vararg windows: String) =
        server.enqueue(MockResponse().setBody("""{"success":true,"data":{"windows":{${windows.joinToString(",")}}}}"""))

    private suspend fun windows(authors: MessageAuthors, count: Int? = 20) =
        api(authors).delta(since = "s", collections = "conversations", windows = count).body()?.data?.windows.orEmpty()

    @After
    fun stop() = server.shutdown()

    @Test
    fun `chaque fenetre retrouve ses auteurs, demandes ensemble`() = runTest {
        serve(window("c1", "a"), window("c2", "b"))

        val served = windows(Authors())

        assertThat(served.mapValues { it.value.messages.single().sender?.displayName }).containsExactly("c1", "Nom a", "c2", "Nom b")
        assertThat(served.getValue("c1").etag).isEqualTo("w-c1")
        assertThat(asked).isEqualTo(1)
        assertThat(server.takeRequest().getHeader("X-Meeshy-Capabilities")).contains("identity-ref-messages")
    }

    @Test
    fun `une fenetre dont un auteur manque est ecartee, les autres restent`() = runTest {
        serve(window("c1", "inconnu"), window("c2", "b"))

        assertThat(windows(Authors()).keys).containsExactly("c2")
        assertThat(server.requestCount).isEqualTo(1)
    }

    @Test
    fun `sans fenetre demandee ni personne connue, la reduction ne s annonce pas`() = runTest {
        serve()
        serve()
        windows(Authors(), count = null)
        windows(Authors(announces = false))

        repeat(2) { assertThat(server.takeRequest().getHeader("X-Meeshy-Capabilities").orEmpty()).doesNotContain("identity-ref-messages") }
    }
}
