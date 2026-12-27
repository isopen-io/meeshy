package me.meeshy.sdk.net

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.Response
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okio.BufferedSink
import org.junit.Test
import retrofit2.http.GET
import java.io.IOException
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutionException
import java.util.concurrent.TimeUnit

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
        harness(status(429, retryAfter = "600"), status(200)) {
            get("/api/v1/conversations")
            assertThat(pause.armed).containsExactly(30_000L)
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
}
