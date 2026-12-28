package me.meeshy.sdk.sync

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.identity.IdentityRefResolver
import me.meeshy.sdk.identity.KnownPeopleStore
import me.meeshy.sdk.identity.KnownPeopleSurfaceIdentities
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.api.SyncApi
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Test

class SyncDeltaClientTest {

    private val server = MockWebServer().apply { start() }
    private val config = MeeshyConfig(apiBaseUrl = server.url("/api/v1/").toString(), socketUrl = "x")
    private val api = MeeshyApi.create(config, InMemoryTokenStore()) {}
    private val seq = SyncSeqTracker().apply { observe(41L) }
    private val client = SyncDeltaClient(api.service(SyncApi::class.java), seq)

    @After
    fun tearDown() = server.shutdown()

    private fun page(rows: String, truncated: Boolean = false, cursor: String? = null, hasGap: Boolean = false) =
        """{"success":true,"data":{"checkpoint":"2026-10-02T10:00:00.000Z","hasGap":$hasGap,"hasMore":$truncated,
            "collections":{"conversations":{"added":[$rows],"modified":[],"deleted":[],"truncated":$truncated,
            "nextCursor":${cursor?.let { "\"$it\"" } ?: "null"}}}}}"""

    private fun ok(body: String, etag: String? = null) =
        MockResponse().setResponseCode(200).setHeader("Content-Type", "application/json").apply { etag?.let { setHeader("ETag", it) } }.setBody(body)

    private val request = SyncDeltaRequest(since = "2026-10-01T00:00:00.000Z")

    @Test
    fun `la requete porte since, collections et le seq annonce`() = runTest {
        server.enqueue(ok(page("""{"id":"c1"}"""), etag = "\"v1\""))

        val outcome = client.conversationsDelta(request) as SyncDeltaOutcome.Delta

        val url = server.takeRequest().requestUrl!!
        assertThat(url.encodedPath).isEqualTo("/api/v1/sync")
        assertThat(url.queryParameter("since")).isEqualTo("2026-10-01T00:00:00.000Z")
        assertThat(url.queryParameter("collections")).isEqualTo("conversations")
        assertThat(url.queryParameter("seq")).isEqualTo("41")
        assertThat(url.queryParameter("cursor")).isNull()
        assertThat(outcome.rows.map { it.id }).containsExactly("c1")
        assertThat(outcome.complete).isTrue()
        assertThat(outcome.validator).isEqualTo("\"v1\"")
        assertThat(outcome.checkpoint).isEqualTo("2026-10-02T10:00:00.000Z")
    }

    private fun listPage(rows: String, truncated: Boolean = false, cursor: String? = null) =
        page(rows, truncated, cursor).replace(""""added":""", """"row":"list","added":""")

    /** #26660 — la ligne riche est demandée ; servie, elle porte l'aperçu et le non-lu. */
    @Test
    fun `la ligne de la liste est demandee, et servie avec ses marques de presence page par page`() = runTest {
        server.enqueue(ok(listPage("""{"id":"c1","unreadCount":2,"lastMessage":{"id":"m1","content":"salut"}}""", truncated = true, cursor = "abc")))
        server.enqueue(ok(listPage("""{"id":"c2"}""")))
        var marks = 0L

        val outcome = client.conversationsDelta(request.copy(mark = { ++marks })) as SyncDeltaOutcome.Delta

        assertThat(server.takeRequest().requestUrl!!.queryParameter("conversationRow")).isEqualTo("list")
        assertThat(outcome.rows).isEmpty()
        assertThat(outcome.listed.map { page -> page.rows.map { it.id } }).containsExactly(listOf("c1"), listOf("c2")).inOrder()
        assertThat(outcome.listed.first().rows.single().unreadCount).isEqualTo(2)
        assertThat(outcome.listed.map { it.requested to it.receipt }).containsExactly(1L to 2L, 3L to 4L).inOrder()
        assertThat(outcome.complete).isTrue()
    }

    /** #26651 — les fenêtres ne se joignent qu'à la première page ; une fenêtre illisible manque seule. */
    @Test
    fun `les fenetres demandees arrivent avec la premiere page`() = runTest {
        val joined = listPage("""{"id":"c1"},{"id":"c2"}""", truncated = true, cursor = "abc").removeSuffix("}}") +
            ""","windows":{"c1":{"success":true,"data":[{"id":"m1","conversationId":"c1"}],"etag":"w1"},"c2":{"data":"?"},"c3":null}}}"""
        server.enqueue(ok(joined))
        server.enqueue(ok(listPage("""{"id":"c4"}""")))

        val outcome = client.conversationsDelta(request.copy(windows = 20)) as SyncDeltaOutcome.Delta

        assertThat(server.takeRequest().requestUrl!!.queryParameter("windows")).isEqualTo("20")
        assertThat(server.takeRequest().requestUrl!!.queryParameter("windows")).isNull()
        assertThat(outcome.windows.keys).containsExactly("c1")
        assertThat(outcome.windows.getValue("c1").messages.single().id).isEqualTo("m1")
        assertThat(outcome.windows.getValue("c1").etag).isEqualTo("w1")
        assertThat(outcome.listed.flatMap { it.rows }.map { it.id }).containsExactly("c1", "c2", "c4")
    }

    /** #23294 — les auteurs des fenêtres se réduisent sur la requête qui les demande, jamais sur la liste seule. */
    @Test
    fun `seule la page qui joint des fenetres annonce ses auteurs reduits`() = runTest {
        val people = KnownPeopleStore(null, backgroundScope)
        val identities = KnownPeopleSurfaceIdentities(people, IdentityRefResolver({ emptyList() }, people, backgroundScope)) { true }
        val announcing = SyncDeltaClient(api.service(SyncApi::class.java), seq, identities)
        server.enqueue(ok(listPage("""{"id":"c1"}""", truncated = true, cursor = "abc")))
        repeat(2) { server.enqueue(ok(listPage("""{"id":"c2"}"""))) }

        announcing.conversationsDelta(request.copy(windows = 20))
        announcing.conversationsDelta(request)

        val announced = List(3) { "identity-ref-messages" in server.takeRequest().getHeader("X-Meeshy-Capabilities").orEmpty() }
        assertThat(announced).containsExactly(true, false, false).inOrder()
    }

    @Test
    fun `une passerelle qui ignore la demande sert ses lignes maigres`() = runTest {
        server.enqueue(ok(page("""{"id":"c1"}""")))

        val outcome = client.conversationsDelta(request) as SyncDeltaOutcome.Delta

        assertThat(outcome.rows.map { it.id }).containsExactly("c1")
        assertThat(outcome.listed).isEmpty()
    }

    @Test
    fun `un 304 sur validateur ne decode rien`() = runTest {
        server.enqueue(MockResponse().setResponseCode(304))

        val outcome = client.conversationsDelta(request.copy(validator = "\"v1\""))

        assertThat(server.takeRequest().getHeader("If-None-Match")).isEqualTo("\"v1\"")
        assertThat(outcome).isEqualTo(SyncDeltaOutcome.NotModified)
    }

    @Test
    fun `une page tronquee continue par curseur et le validateur tombe`() = runTest {
        server.enqueue(ok(page("""{"id":"c1"}""", truncated = true, cursor = "abc"), etag = "\"p1\""))
        server.enqueue(ok(page("""{"id":"c2"}""")))

        val outcome = client.conversationsDelta(request) as SyncDeltaOutcome.Delta

        server.takeRequest()
        assertThat(server.takeRequest().requestUrl!!.queryParameter("cursor")).isEqualTo("abc")
        assertThat(outcome.rows.map { it.id }).containsExactly("c1", "c2").inOrder()
        assertThat(outcome.complete).isTrue()
        assertThat(outcome.validator).isNull()
    }

    @Test
    fun `un trou n'est pas une fenetre complete`() = runTest {
        server.enqueue(ok(page("""{"id":"c1"}""", hasGap = true)))

        val outcome = client.conversationsDelta(request) as SyncDeltaOutcome.Delta

        assertThat(outcome.hasGap).isTrue()
        assertThat(outcome.complete).isFalse()
    }

    @Test
    fun `404 et 501 d'un ancien serveur sont une indisponibilite`() = runTest {
        server.enqueue(MockResponse().setResponseCode(404).setBody("""{"success":false,"error":"nf"}"""))
        server.enqueue(MockResponse().setResponseCode(501))

        assertThat(client.conversationsDelta(request)).isInstanceOf(SyncDeltaOutcome.Unavailable::class.java)
        assertThat(client.conversationsDelta(request)).isInstanceOf(SyncDeltaOutcome.Unavailable::class.java)
    }

    @Test
    fun `UNSUPPORTED_COLLECTION et un corps illisible sont une indisponibilite`() = runTest {
        server.enqueue(MockResponse().setResponseCode(400).setBody("""{"success":false,"error":{"code":"UNSUPPORTED_COLLECTION"}}"""))
        server.enqueue(ok("pas du json"))

        assertThat(client.conversationsDelta(request)).isInstanceOf(SyncDeltaOutcome.Unavailable::class.java)
        assertThat(client.conversationsDelta(request)).isInstanceOf(SyncDeltaOutcome.Unavailable::class.java)
    }
}
