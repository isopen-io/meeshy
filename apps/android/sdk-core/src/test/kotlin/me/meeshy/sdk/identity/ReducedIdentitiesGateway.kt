package me.meeshy.sdk.identity

import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import me.meeshy.sdk.model.net.ClientCapabilities
import me.meeshy.sdk.model.net.ClientCapability
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.api.PersonIdentitiesApi
import okhttp3.HttpUrl
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okio.ByteString.Companion.encodeUtf8

/**
 * La passerelle, sur les pages qu'elle a sérialisées (`identity-ref/…`, relevées à travers `servedPeopleForSurface`) :
 * réduites quand la lecture annonce SA surface, entières sinon. [olderServer] ignore l'annonce ; [turned] dit ce que la page
 * est devenue à cette adresse (d'autres messages, d'autres curseurs) ; [answer] répond à `GET /users/identities`.
 */
internal class ReducedIdentitiesGateway(
    private val olderServer: Boolean = false,
    private val turned: (HttpUrl, String) -> String = { _, body -> body },
    private val answer: (List<String>) -> MockResponse = ::identitiesOf,
) : Dispatcher() {

    /** Une page demandée : son adresse, les surfaces annoncées, le validateur envoyé. */
    data class PageRead(val path: String, val surfaces: List<String>, val validator: String?)

    private val requests = CopyOnWriteArrayList<RecordedRequest>()

    val pages: List<PageRead>
        get() = requests.filterNot { it.isIdentityLookup }.map { PageRead(it.path(), it.surfaces(), it.getHeader("If-None-Match")) }

    val identityLookups: List<List<String>> get() = requests.filter { it.isIdentityLookup }.map { it.askedIds() }

    override fun dispatch(request: RecordedRequest): MockResponse {
        requests += request
        if (request.isIdentityLookup) return answer(request.askedIds())
        val (page, surface) = served(request.path())
        val reduced = !olderServer && surface.wire in request.surfaces()
        val body = turned(requireNotNull(request.requestUrl), recorded("$page.${if (reduced) "reduced" else "whole"}"))
        val etag = "\"${body.encodeUtf8().sha256().hex()}\""
        if (request.getHeader("If-None-Match") == etag) return MockResponse().setResponseCode(304).setHeader("ETag", etag)
        return json(body).setHeader("ETag", etag)
    }

    private fun served(path: String): Pair<String, ClientCapability> = when {
        path.endsWith("/messages") -> "messages" to ClientCapability.IDENTITY_REF_MESSAGES
        "/comments" in path -> "comments" to ClientCapability.IDENTITY_REF_COMMENTS
        else -> "feed" to ClientCapability.IDENTITY_REF_FEED
    }

    private val RecordedRequest.isIdentityLookup: Boolean get() = path().endsWith("/users/identities")

    private fun RecordedRequest.path(): String = requireNotNull(requestUrl).encodedPath

    private fun RecordedRequest.askedIds(): List<String> = requireNotNull(requestUrl).queryParameter("ids").orEmpty().split(",")

    private fun RecordedRequest.surfaces(): List<String> =
        getHeader(ClientCapabilities.HEADER_NAME).orEmpty().split(",").map { it.trim() }.filter { it.startsWith("identity-ref") }

    companion object {
        const val AWA = "64c0000000000000000000a1"
        const val BOB = "64c0000000000000000000b2"

        private val people = mapOf(
            AWA to """{"id":"$AWA","username":"awa","displayName":"Awa","avatar":"https://cdn.example/awa.jpg",
                "profileDecor":{"avatarRing":{"pack":"ember","item":"aurora","origin":"official","contract":"0123456789abcdef.json"}},
                "identityVersion":"84b96da5e252ddd4"}""",
            BOB to """{"id":"$BOB","username":"bob","displayName":"Bob","avatar":null,"identityVersion":"4119324dc53f551e"}""",
            "000000000000000000000002" to
                """{"id":"000000000000000000000002","username":"alice","displayName":"alice","avatar":null,"identityVersion":"ed22ede3b9af0c21"}""",
            "000000000000000000000003" to
                """{"id":"000000000000000000000003","username":"bob","displayName":"bob","avatar":null,"identityVersion":"a4598365495a5d20"}""",
        )

        /** Une personne que le lecteur ne peut pas voir est absente de la réponse, sans erreur. */
        fun identitiesOf(ids: List<String>): MockResponse =
            json("""{"success":true,"data":{"people":[${ids.mapNotNull(people::get).joinToString(",")}]}}""")

        fun refusal(status: Int, code: String): MockResponse =
            json("""{"success":false,"error":"refus","message":"refus","code":"$code"}""").setResponseCode(status)

        fun recorded(page: String): String =
            requireNotNull(ReducedIdentitiesGateway::class.java.classLoader?.getResourceAsStream("identity-ref/$page.json")) { page }
                .use { it.readBytes().decodeToString() }

        private fun json(body: String): MockResponse =
            MockResponse().setResponseCode(200).setHeader("Content-Type", "application/json").setBody(body)
    }
}

/** [KnownPeopleModule] devant [gateway] : l'assemblage HTTP de production, le cache de personnes en mémoire. */
internal class ReducedIdentitiesBench(val gateway: ReducedIdentitiesGateway, announce: Boolean = true) : AutoCloseable {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val server = MockWebServer().apply {
        dispatcher = gateway
        start()
    }

    val api: MeeshyApi = MeeshyApi.create(
        MeeshyConfig(apiBaseUrl = server.url("/api/v1/").toString(), socketUrl = "x"),
        InMemoryTokenStore(),
    )
    val store = KnownPeopleStore(null, scope)
    private val lookups = api.service(PersonIdentitiesApi::class.java)

    val identities: SurfaceIdentities = KnownPeopleSurfaceIdentities(
        store = store,
        resolver = IdentityRefResolver(
            fetch = { ids -> lookups.identities(ids.joinToString(",")).takeIf { it.success }?.data?.people },
            store = store,
            scope = scope,
        ),
        announce = { announce },
    )

    override fun close() {
        scope.cancel()
        server.shutdown()
    }
}
