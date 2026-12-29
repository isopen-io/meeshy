package me.meeshy.sdk.net

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.yield
import me.meeshy.sdk.model.ApiResponse
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okio.BufferedSink
import org.junit.Test
import retrofit2.http.GET
import java.io.IOException
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutionException
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

class ReplayingCallFactoryTest {

    /** Une attente observée : [resumesAtOnce] rejoue sans délai, sinon l'attente reste ouverte jusqu'à [release]. */
    private class RecordedPause(private val resumesAtOnce: Boolean) : ReplayPause {
        val armed = mutableListOf<Long>()
        val waiting = CountDownLatch(1)
        var disarmed = 0
        private var held: (() -> Unit)? = null

        override fun arm(delayMillis: Long, resume: () -> Unit): () -> Unit {
            armed += delayMillis
            if (resumesAtOnce) resume() else held = resume
            waiting.countDown()
            return { disarmed++ }
        }

        fun release() = held?.invoke()
    }

    private class Harness(val server: MockWebServer, resumesAtOnce: Boolean) {
        val client = OkHttpClient()
        val pause = RecordedPause(resumesAtOnce)
        val transition = SessionTransitionFlags()
        val factory = ReplayingCallFactory(client, transition, pause, jitter = { 0.0 })

        fun request(path: String): Request = Request.Builder().url(server.url(path)).build()

        fun send(call: Call): CompletableFuture<Int> {
            val answer = CompletableFuture<Int>()
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) {
                    check(answer.completeExceptionally(e)) { "une seule issue par appel" }
                }

                override fun onResponse(call: Call, response: Response) {
                    check(answer.complete(response.use { it.code })) { "une seule issue par appel" }
                }
            })
            return answer
        }

        fun get(path: String): Int = send(factory.newCall(request(path))).get(10, TimeUnit.SECONDS)
    }

    private fun harness(vararg responses: MockResponse, resumesAtOnce: Boolean = true, block: Harness.() -> Unit) {
        val server = MockWebServer().apply { responses.forEach(::enqueue); start() }
        try {
            Harness(server, resumesAtOnce).block()
        } finally {
            server.shutdown()
        }
    }

    private fun status(code: Int, body: String = "", retryAfter: String? = null) =
        MockResponse().setResponseCode(code).setBody(body).apply { retryAfter?.let { addHeader("Retry-After", it) } }

    private fun failureOf(answer: CompletableFuture<Int>): Throwable? =
        (runCatching { answer.get(10, TimeUnit.SECONDS) }.exceptionOrNull() as? ExecutionException)?.cause

    @Test
    fun `un 429 puis un 200 est rejoue apres Retry-After`() =
        harness(status(429, retryAfter = "8"), status(200)) {
            assertThat(get("/api/v1/conversations")).isEqualTo(200)
            assertThat(server.requestCount).isEqualTo(2)
            assertThat(pause.armed).containsExactly(8_000L)
        }

    @Test
    fun `sans Retry-After l'attente monte de 5 a 20 secondes`() =
        harness(status(503), status(503), status(503), status(200)) {
            assertThat(get("/api/v1/conversations")).isEqualTo(200)
            assertThat(pause.armed).containsExactly(5_000L, 10_000L, 20_000L).inOrder()
        }

    @Test
    fun `trois echecs rejoues puis la quatrieme reponse remonte telle quelle`() =
        harness(status(503), status(503), status(503), status(503), status(200)) {
            assertThat(get("/api/v1/conversations")).isEqualTo(503)
            assertThat(server.requestCount).isEqualTo(4)
        }

    @Test
    fun `Retry-After superieur a 30 s est plafonne`() =
        harness(status(429, retryAfter = "45"), status(200)) {
            get("/api/v1/conversations")
            assertThat(pause.armed).containsExactly(30_000L)
        }

    @Test
    fun `apres un Retry-After un rattrapage de fond attend l'heure dite, une lecture d'ecran non`() =
        harness(status(503, retryAfter = "5"), status(200), status(200), resumesAtOnce = false) {
            send(runBlocking { withoutReplay { factory.newCall(request("/api/v1/sync")) } }).get(10, TimeUnit.SECONDS)

            val held = send(runBlocking { withoutReplay { factory.newCall(request("/api/v1/relations/states")) } })
            assertThat(pause.armed.single()).isIn(1L..5_000L)
            assertThat(get("/api/v1/conversations")).isEqualTo(200)
            assertThat(server.requestCount).isEqualTo(2)

            pause.release()
            assertThat(held.get(10, TimeUnit.SECONDS)).isEqualTo(200)
        }

    @Test
    fun `six lectures lentes de fond ne retardent pas une lecture d'ecran, et quatre au plus courent de front`() {
        val gate = CountDownLatch(1)
        val full = CountDownLatch(4)
        val running = AtomicInteger()
        val most = AtomicInteger()
        val server = MockWebServer().apply {
            dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    if (request.path != "/fond") return status(200)
                    most.accumulateAndGet(running.incrementAndGet(), ::maxOf)
                    full.countDown()
                    gate.await(10, TimeUnit.SECONDS)
                    running.decrementAndGet()
                    return status(200)
                }
            }
            start()
        }
        try {
            val transition = SessionTransitionFlags()
            val contributors = builtInContributors(
                MeeshyConfig(), InMemoryTokenStore(), {}, SessionRefresher(InMemoryTokenStore()) { null }, transition,
            ).filter { it.id == "dispatcher" }
            val factory = ReplayingCallFactory(HttpClientAssembler.build(contributors), transition)
            fun get(path: String) = Request.Builder().url(server.url(path)).build()
            fun answerOf(call: Call) = CompletableFuture<Int>().also { answer ->
                call.enqueue(object : Callback {
                    override fun onFailure(call: Call, e: IOException) { answer.completeExceptionally(e) }
                    override fun onResponse(call: Call, response: Response) { answer.complete(response.use { it.code }) }
                })
            }
            val slow = runBlocking { withoutReplay { List(6) { answerOf(factory.newCall(get("/fond"))) } } }
            assertThat(full.await(10, TimeUnit.SECONDS)).isTrue()

            assertThat(answerOf(factory.newCall(get("/ecran"))).get(5, TimeUnit.SECONDS)).isEqualTo(200)
            assertThat(slow.none { it.isDone }).isTrue()

            gate.countDown()
            assertThat(slow.map { it.get(10, TimeUnit.SECONDS) }.toSet()).containsExactly(200)
            assertThat(most.get()).isEqualTo(4)
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun `un rattrapage annule dans la file rend sa place`() =
        harness(status(503, retryAfter = "5"), status(200), resumesAtOnce = false) {
            send(runBlocking { withoutReplay { factory.newCall(request("/api/v1/sync")) } }).get(10, TimeUnit.SECONDS)
            val call = runBlocking { withoutReplay { factory.newCall(request("/api/v1/sync")) } }
            val answer = send(call)

            call.cancel()
            pause.release()

            assertThat(failureOf(answer)).hasMessageThat().isEqualTo("Canceled")
            assertThat(server.requestCount).isEqualTo(1)
        }

    @Test
    fun `un Retry-After de plus d'une minute n'est pas rejoue, le refus se dit tout de suite`() =
        harness(status(429, retryAfter = "600"), status(200)) {
            assertThat(get("/api/v1/conversations")).isEqualTo(429)
            assertThat(server.requestCount).isEqualTo(1)
            assertThat(pause.armed).isEmpty()
        }

    @Test
    fun `un 503 signe sans Retry-After se rejoue a 2 puis 4 secondes et se dit`() =
        harness(*Array(4) { status(503, SOS_BUSY) }) {
            assertThat(get("/api/v1/me/sos")).isEqualTo(503)
            assertThat(server.requestCount).isEqualTo(3)
            assertThat(pause.armed).containsExactly(2_000L, 4_000L).inOrder()
        }

    @Test
    fun `une passerelle qui se vide garde l'echelle d'un redeploiement, son code ne la raccourcit pas`() =
        harness(status(503, DRAINING, retryAfter = "5"), status(503, DRAINING), status(503, "no available server"), status(200)) {
            assertThat(get("/api/v1/conversations")).isEqualTo(200)
            assertThat(pause.armed).containsExactly(5_000L, 10_000L, 20_000L).inOrder()
        }

    @Test
    fun `une lecture que le routeur ne peut remettre attend le retour de la passerelle`() {
        listOf(502, 504).forEach { code ->
            harness(status(code, "<html>Bad Gateway</html>"), status(200)) {
                assertThat(get("/api/v1/conversations")).isEqualTo(200)
                assertThat(pause.armed).containsExactly(5_000L)
            }
        }
    }

    @Test
    fun `une ecriture que le routeur a peut-etre remise ne repart pas toute seule`() {
        listOf(502, 504).forEach { code ->
            harness(status(code, "<html>Bad Gateway</html>"), status(200)) {
                val sent = request("/api/v1/conversations/c/messages").newBuilder().post("{}".toRequestBody()).build()

                assertThat(send(factory.newCall(sent)).get(10, TimeUnit.SECONDS)).isEqualTo(code)
                assertThat(server.requestCount).isEqualTo(1)
            }
        }
    }

    @Test
    fun `un 429 DAILY_COMMENT_LIMIT n'est jamais rejoue`() =
        harness(status(429, """{"success":false,"code":"DAILY_COMMENT_LIMIT"}"""), status(200)) {
            assertThat(get("/api/v1/posts/p/comments")).isEqualTo(429)
            assertThat(server.requestCount).isEqualTo(1)
            assertThat(pause.armed).isEmpty()
        }

    @Test
    fun `DAILY_REACTION_LIMIT et NEWCOMER_SLOW_MODE ne sont jamais rejoues`() {
        listOf("DAILY_REACTION_LIMIT", "NEWCOMER_SLOW_MODE").forEach { code ->
            harness(status(429, """{"code":"$code"}"""), status(200)) {
                assertThat(get("/api/v1/x")).isEqualTo(429)
                assertThat(server.requestCount).isEqualTo(1)
            }
        }
    }

    @Test
    fun `un refus du budget d'identites n'est jamais rejoue, 429 comme 503`() {
        listOf(429 to "IDENTITY_LOOKUP_BUDGET_EXCEEDED", 503 to "IDENTITY_LOOKUP_BUDGET_UNAVAILABLE").forEach { (code, refusal) ->
            harness(status(code, """{"success":false,"code":"$refusal"}"""), status(200)) {
                assertThat(get("/api/v1/users/identities?ids=a")).isEqualTo(code)
                assertThat(server.requestCount).isEqualTo(1)
                assertThat(pause.armed).isEmpty()
            }
        }
    }

    @Test
    fun `une route signal n'est jamais rejouee`() =
        harness(status(503), status(200)) {
            assertThat(get("/api/v1/signal/prekeys")).isEqualTo(503)
            assertThat(server.requestCount).isEqualTo(1)
        }

    @Test
    fun `les autres statuts ne sont pas rejoues`() =
        harness(status(500), status(200)) {
            assertThat(get("/api/v1/conversations")).isEqualTo(500)
            assertThat(server.requestCount).isEqualTo(1)
        }

    @Test
    fun `un corps qui ne s'emet qu'une fois ne repart pas`() =
        harness(status(503), status(200)) {
            val once = object : RequestBody() {
                override fun contentType(): MediaType? = null
                override fun isOneShot(): Boolean = true
                override fun writeTo(sink: BufferedSink) {
                    sink.writeUtf8("x")
                }
            }
            val sent = request("/api/v1/attachments").newBuilder().post(once).build()

            assertThat(send(factory.newCall(sent)).get(10, TimeUnit.SECONDS)).isEqualTo(503)
            assertThat(server.requestCount).isEqualTo(1)
        }

    @Test
    fun `un rattrapage de fond ne part qu'une fois`() =
        harness(status(503, retryAfter = "5"), status(200)) {
            val call = runBlocking { withoutReplay { factory.newCall(request("/api/v1/sync")) } }

            assertThat(send(call).get(10, TimeUnit.SECONDS)).isEqualTo(503)
            assertThat(server.requestCount).isEqualTo(1)
            assertThat(pause.armed).isEmpty()
            assertThat(get("/api/v1/conversations")).isEqualTo(200)
        }

    @Test
    fun `l'attente ne tient aucun creneau du repartiteur`() =
        harness(status(503), status(200), resumesAtOnce = false) {
            val answer = send(factory.newCall(request("/api/v1/conversations")))
            assertThat(pause.waiting.await(10, TimeUnit.SECONDS)).isTrue()

            val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
            while (client.dispatcher.runningCallsCount() > 0 && System.nanoTime() < deadline) Thread.sleep(5)
            assertThat(client.dispatcher.runningCallsCount()).isEqualTo(0)

            pause.release()
            assertThat(answer.get(10, TimeUnit.SECONDS)).isEqualTo(200)
        }

    @Test
    fun `annuler pendant l'attente rend la main une fois et rien ne repart`() =
        harness(status(503), status(200), resumesAtOnce = false) {
            val call = factory.newCall(request("/api/v1/conversations"))
            val answer = send(call)
            assertThat(pause.waiting.await(10, TimeUnit.SECONDS)).isTrue()

            call.cancel()
            pause.release()

            assertThat(failureOf(answer)).hasMessageThat().isEqualTo("Canceled")
            assertThat(call.isCanceled()).isTrue()
            assertThat(server.requestCount).isEqualTo(1)
        }

    @Test
    fun `une session finie pendant l'attente ne rejoue rien sous la suivante`() =
        harness(status(503), status(200), resumesAtOnce = false) {
            val answer = send(factory.newCall(request("/api/v1/conversations")))
            assertThat(pause.waiting.await(10, TimeUnit.SECONDS)).isTrue()

            transition.bumpGeneration()
            pause.release()

            assertThat(failureOf(answer)).isInstanceOf(SessionEndedDuringRequestException::class.java)
            assertThat(server.requestCount).isEqualTo(1)
        }

    interface Probe {
        @GET("probe")
        suspend fun probe(): okhttp3.ResponseBody

        @GET("probe")
        suspend fun read(): ApiResponse<List<String>>
    }

    @Test
    fun `l'ecran recoit un refus long tout de suite, avec sa phrase`() = runBlocking {
        val server = MockWebServer().apply { enqueue(status(429, RATE_LIMITED, retryAfter = "900")); enqueue(status(200)); start() }
        try {
            val config = MeeshyConfig(apiBaseUrl = server.url("/api/v1/").toString(), socketUrl = "x")
            val api = MeeshyApi.from(MeeshyApi.buildRetrofit(config, OkHttpClient()))

            val answer = withTimeoutOrNull(10_000L) { apiCall { api.service(Probe::class.java).read() } }

            val refusal = (answer as? NetworkResult.Failure)?.error
            assertThat(refusal?.httpStatus).isEqualTo(429)
            assertThat(refusal?.servedMessage).isEqualTo(TOO_MANY_LOGINS)
            assertThat(server.requestCount).isEqualTo(1)
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun `quitter l'ecran pendant l'attente libere la coroutine aussitot`() = runBlocking {
        val server = MockWebServer().apply { enqueue(status(503, retryAfter = "30")); start() }
        try {
            val config = MeeshyConfig(apiBaseUrl = server.url("/api/v1/").toString(), socketUrl = "x")
            val api = MeeshyApi.from(MeeshyApi.buildRetrofit(config, OkHttpClient()))
            val screen = launch { api.service(Probe::class.java).probe() }
            yield()
            assertThat(server.takeRequest(10, TimeUnit.SECONDS)).isNotNull()

            val leavingAt = System.nanoTime()
            screen.cancelAndJoin()

            assertThat(TimeUnit.NANOSECONDS.toSeconds(System.nanoTime() - leavingAt)).isLessThan(5)
            assertThat(server.requestCount).isEqualTo(1)
        } finally {
            server.shutdown()
        }
    }

    private companion object {
        const val TOO_MANY_LOGINS = "Trop de tentatives de connexion. Veuillez réessayer dans 15 minutes."

        /** `utils/rate-limiter.ts` : le corps d'un 429 de limite de débit. */
        const val RATE_LIMITED = """{"success":false,"message":"$TOO_MANY_LOGINS","error":"RATE_LIMIT_EXCEEDED","retryAfter":900,"limit":5}"""

        /** `routes/me/sos.ts` : la passerelle est debout, un verrou est pris. */
        const val SOS_BUSY = """{"success":false,"error":"Réessayez dans un instant","code":"SOS_BUSY"}"""

        /** `utils/shutdown-drain.ts` : elle se vide avant un redéploiement. */
        const val DRAINING = """{"success":false,"error":"Service momentanément indisponible","code":"SERVICE_SHUTTING_DOWN"}"""
    }
}
