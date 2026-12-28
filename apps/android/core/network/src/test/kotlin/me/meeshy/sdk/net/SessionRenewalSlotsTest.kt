package me.meeshy.sdk.net

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.Interceptor
import okhttp3.Response
import okhttp3.ResponseBody
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.Test
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.POST
import retrofit2.http.Path
import java.util.Base64
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * #26657 — renouveler le jeton n'occupe plus les créneaux réseau. OkHttp ne tient que cinq appels à la fois par hôte : cinq
 * lectures parties sous un jeton échu les prenaient tous, et le renouvellement qu'elles attendaient n'en trouvait aucun.
 * Le client est celui que l'application assemble, et la passerelle répond ses vraies enveloppes.
 */
class SessionRenewalSlotsTest {

    interface Probe {
        @GET("probe/{id}")
        suspend fun read(@Path("id") id: Int): ResponseBody

        @GET("probe/other")
        suspend fun readUnder(@Header("Authorization") identity: String): ResponseBody

        @POST("probe/messages")
        suspend fun write(): ResponseBody
    }

    private class Gateway(
        private val renewal: () -> MockResponse,
        private val answer: (RecordedRequest) -> MockResponse,
    ) : Dispatcher() {
        val renewals = ConcurrentLinkedQueue<RecordedRequest>()
        val answered = ConcurrentLinkedQueue<RecordedRequest>()

        override fun dispatch(request: RecordedRequest): MockResponse {
            if (request.path == "/api/v1/auth/refresh") {
                renewals += request
                return renewal()
            }
            answered += request
            return answer(request)
        }
    }

    /** Les cinq lectures prennent leur créneau ENSEMBLE, comme au lancement de l'app ; [HttpPriority] le place avant le jeton. */
    private class FiveAtOnce : Interceptor {
        private val arrived = CountDownLatch(5)

        override fun intercept(chain: Interceptor.Chain): Response {
            if (chain.request().url.pathSegments.last().toIntOrNull() != null) {
                arrived.countDown()
                arrived.await(3, TimeUnit.SECONDS)
            }
            return chain.proceed(chain.request())
        }
    }

    private class App(val gateway: Gateway, server: MockWebServer, jwt: String) {
        val store = InMemoryTokenStore(jwt = jwt, sessionToken = "session-1", userId = "u1")
        val expirations = ConcurrentLinkedQueue<Unit>()
        val calls: Probe = MeeshyApi.create(
            MeeshyConfig(apiBaseUrl = server.url("/api/v1/").toString(), socketUrl = "x"),
            store,
            onSessionExpired = { expirations += Unit },
            extraContributors = listOf(
                HttpClientContributor.of("five-at-once", HttpPriority.PROACTIVE_REFRESH - 1) { it.addInterceptor(FiveAtOnce()) },
            ),
        ).service(Probe::class.java)
    }

    private fun jwt(expEpochSeconds: Long, signature: String): String =
        "h." + Base64.getUrlEncoder().withoutPadding().encodeToString("""{"exp":$expEpochSeconds}""".toByteArray()) + ".$signature"

    private val expired = jwt(1, "expired")
    private val live = jwt(4_102_444_800, "live")
    private val fresh = jwt(4_102_444_800, "fresh")

    private fun renewed() = MockResponse().setHeader("Content-Type", "application/json").setBody(
        """{"success":true,"data":{"user":{"id":"u1","username":"lea"},"token":"$fresh","sessionToken":"session-1","expiresIn":86400}}""",
    )

    private fun draining() = MockResponse().setResponseCode(503).setHeader("Retry-After", "5")
        .setBody("""{"success":false,"error":"Service momentanément indisponible","code":"SERVICE_SHUTTING_DOWN"}""")

    private fun served() = MockResponse().setBody("ok")

    private fun running(
        jwt: String,
        renewal: () -> MockResponse,
        answer: (RecordedRequest) -> MockResponse = { served() },
        block: suspend App.(CoroutineScope) -> Unit,
    ) {
        val gateway = Gateway(renewal, answer)
        val server = MockWebServer().apply { dispatcher = gateway; start() }
        try {
            runBlocking(Dispatchers.IO) { withTimeout(20_000) { App(gateway, server, jwt).block(this) } }
        } finally {
            server.shutdown()
        }
    }

    /** Sous les 5 s du premier barreau de rejeu : une réponse qui l'attend arrive trop tard. */
    private suspend fun <T> promptly(block: suspend () -> T): T = withTimeout(4_000) { block() }

    private suspend fun App.fiveReads(scope: CoroutineScope): List<String> =
        promptly { (1..5).map { id -> scope.async { calls.read(id).string() } }.awaitAll() }

    private fun identitiesOf(gateway: Gateway) = gateway.answered.map { it.getHeader("Authorization") }.toSet()

    @Test
    fun `cinq lectures sous un jeton echu font un seul renouvellement et recoivent leurs cinq reponses`() =
        running(expired, renewal = ::renewed) { scope ->
            assertThat(fiveReads(scope)).hasSize(5)

            assertThat(gateway.renewals).hasSize(1)
            assertThat(identitiesOf(gateway)).containsExactly("Bearer $fresh")
            assertThat(store.jwt).isEqualTo(fresh)
        }

    @Test
    fun `cinq refus simultanes qui tiennent les cinq creneaux laissent passer le renouvellement`() {
        val allRefusedTogether = CountDownLatch(5)
        running(
            live,
            renewal = ::renewed,
            answer = { request ->
                if (request.getHeader("Authorization") == "Bearer $fresh") {
                    served()
                } else {
                    allRefusedTogether.countDown()
                    allRefusedTogether.await(3, TimeUnit.SECONDS)
                    MockResponse().setResponseCode(401).setBody("""{"success":false,"error":"Token expired","code":"TOKEN_EXPIRED"}""")
                }
            },
        ) { scope ->
            assertThat(fiveReads(scope)).hasSize(5)

            assertThat(gateway.renewals).hasSize(1)
            assertThat(expirations).isEmpty()
        }
    }

    @Test
    fun `un renouvellement freine n'est ni rejoue ni attendu, les lectures passent et la session reste`() {
        val inTheWayOfARedeploy = listOf(
            draining(),
            MockResponse().setResponseCode(503),
            MockResponse().setResponseCode(502).setBody("<html>Bad Gateway</html>"),
            MockResponse().setResponseCode(404).setBody("404 page not found"),
        )
        inTheWayOfARedeploy.forEach { refusal ->
            running(expired, renewal = { refusal.clone() }) { scope ->
                assertThat(fiveReads(scope)).hasSize(5)

                assertThat(gateway.renewals).hasSize(1)
                assertThat(store.jwt).isEqualTo(expired)
                assertThat(expirations).isEmpty()
            }
        }
    }

    @Test
    fun `pendant un renouvellement lent les autres appels passent`() {
        val release = CountDownLatch(1)
        running(expired, renewal = { release.await(10, TimeUnit.SECONDS); renewed() }) { scope ->
            val waiting = (1..5).map { id -> scope.async { calls.read(id).string() } }
            while (gateway.renewals.isEmpty()) delay(10)

            assertThat(promptly { calls.readUnder("Bearer other").string() }).isEqualTo("ok")

            release.countDown()
            assertThat(promptly { waiting.awaitAll() }).hasSize(5)
            assertThat(gateway.renewals).hasSize(1)
        }
    }

    @Test
    fun `quitter l'ecran rend les creneaux aussitot, et le renouvellement va a son terme`() {
        val release = CountDownLatch(1)
        running(
            live,
            renewal = { release.await(10, TimeUnit.SECONDS); renewed() },
            answer = { request ->
                if (request.getHeader("Authorization") == "Bearer $live") MockResponse().setResponseCode(401) else served()
            },
        ) { scope ->
            val screen = (1..5).map { id -> scope.launch { calls.read(id) } }
            while (gateway.answered.size < 5 || gateway.renewals.isEmpty()) delay(10)

            screen.forEach { it.cancelAndJoin() }

            assertThat(promptly { calls.readUnder("Bearer other").string() }).isEqualTo("ok")
            release.countDown()
            promptly { while (store.jwt != fresh) delay(10) }
            assertThat(gateway.renewals).hasSize(1)
        }
    }

    @Test
    fun `le renouvellement qui precede un envoi ne prend pas la cle de cet envoi`() =
        running(expired, renewal = ::renewed) {
            val cmid = "cmid_3f2504e0-4f89-41d3-9a0c-0305e82c3301"

            promptly { withMutationId(cmid) { calls.write() } }

            assertThat(gateway.answered.single().getHeader("X-Client-Mutation-Id")).isEqualTo(cmid)
            assertThat(gateway.renewals.single().getHeader("X-Client-Mutation-Id")).isNull()
        }
}
