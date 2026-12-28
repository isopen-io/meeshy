package me.meeshy.sdk.net

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestCoroutineScheduler
import okhttp3.Call
import okhttp3.Callback
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Test
import java.io.IOException
import java.util.Base64
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutionException
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * #26657 — ce qui attend le jeton n'est pas encore un appel : il ne part ni après que l'écran l'a abandonné, ni sous la
 * session d'un autre compte.
 */
class RenewingCallFactoryTest {

    private val expired = "h." + Base64.getUrlEncoder().withoutPadding().encodeToString("""{"exp":1}""".toByteArray()) + ".s"

    /** Le coffre d'Android retient le fil qui le lit (Keystore, déchiffrement) : [readers] dit lesquels l'ont lu. */
    private class WatchedTokenStore(private val vault: TokenStore) : TokenStore by vault {
        val readers: MutableSet<Thread> = ConcurrentHashMap.newKeySet()

        override var jwt: String?
            get() = vault.jwt.also { readers += Thread.currentThread() }
            set(value) {
                vault.jwt = value
            }
    }

    private inner class Harness(val server: MockWebServer, scope: CoroutineScope?, answer: suspend () -> String?) {
        val store = WatchedTokenStore(InMemoryTokenStore(jwt = expired, sessionToken = "session-a", userId = "a"))
        val transition = SessionTransitionFlags()
        val renewals = AtomicInteger()
        var now = 10_000.0
        val refresher = SessionRefresher(store, transition, nowEpochSeconds = { now }) {
            renewals.incrementAndGet()
            answer()
        }
        val client: OkHttpClient = OkHttpClient.Builder()
            .addInterceptor(ProactiveRefreshInterceptor(refresher))
            .addInterceptor(AuthInterceptor(store, transition))
            .authenticator(RefreshAuthenticator(store, refresher))
            .build()
        val factory =
            scope?.let { RenewingCallFactory(client, refresher, transition, it) } ?: RenewingCallFactory(client, refresher, transition)

        fun request(path: String = "/api/v1/conversations"): Request.Builder = Request.Builder().url(server.url(path))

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

        fun get(path: String = "/api/v1/conversations"): Int =
            send(factory.newCall(request(path).build())).get(10, TimeUnit.SECONDS)

        fun awaitRenewals(count: Int) {
            val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
            while (renewals.get() < count && System.nanoTime() < deadline) Thread.sleep(5)
            assertThat(renewals.get()).isEqualTo(count)
        }
    }

    private fun harness(
        vararg responses: MockResponse,
        renewal: suspend () -> String?,
        scope: CoroutineScope? = null,
        block: Harness.() -> Unit,
    ) {
        val server = MockWebServer().apply { responses.forEach(::enqueue); start() }
        try {
            Harness(server, scope, renewal).block()
        } finally {
            server.shutdown()
        }
    }

    private fun failureOf(answer: CompletableFuture<Int>): Throwable? =
        (runCatching { answer.get(10, TimeUnit.SECONDS) }.exceptionOrNull() as? ExecutionException)?.cause

    @Test
    fun `l'attente du jeton ne tient aucun creneau`() {
        val renewal = CompletableDeferred<String?>()
        harness(MockResponse(), renewal = { renewal.await() }) {
            val answer = send(factory.newCall(request().build()))
            awaitRenewals(1)

            assertThat(client.dispatcher.runningCallsCount() + client.dispatcher.queuedCallsCount()).isEqualTo(0)

            renewal.complete("fresh")
            assertThat(answer.get(10, TimeUnit.SECONDS)).isEqualTo(200)
            assertThat(server.takeRequest().getHeader("Authorization")).isEqualTo("Bearer fresh")
        }
    }

    @Test
    fun `annuler pendant l'attente rend la main une fois, rien ne part, et le jeton neuf est garde`() {
        val renewal = CompletableDeferred<String?>()
        harness(MockResponse(), renewal = { renewal.await() }) {
            val call = factory.newCall(request().build())
            val answer = send(call)
            awaitRenewals(1)
            assertThat(call.isExecuted()).isTrue()

            call.cancel()

            assertThat(failureOf(answer)).hasMessageThat().isEqualTo("Canceled")
            assertThat(call.isCanceled()).isTrue()
            renewal.complete("fresh")
            assertThat(store.jwt).isEqualTo("fresh")
            assertThat(server.requestCount).isEqualTo(0)
        }
    }

    @Test
    fun `un envoi demande sous un compte quitte pendant l'attente ne part pas sous le suivant`() {
        val renewal = CompletableDeferred<String?>()
        harness(MockResponse(), renewal = { renewal.await() }) {
            val answer = send(factory.newCall(request().post("bonjour".toRequestBody()).build()))
            awaitRenewals(1)

            transition.bumpGeneration()
            store.jwt = "jwt-b"
            store.userId = "b"
            renewal.complete("fresh-a")

            assertThat(failureOf(answer)).isInstanceOf(SessionEndedDuringRequestException::class.java)
            assertThat(server.requestCount).isEqualTo(0)
            assertThat(store.jwt).isEqualTo("jwt-b")
        }
    }

    @Test
    fun `une passerelle qui ne repond pas n'est rappelee qu'apres trente secondes`() =
        harness(MockResponse(), MockResponse(), MockResponse(), renewal = { throw IOException("timeout") }) {
            assertThat(get()).isEqualTo(200)
            assertThat(renewals.get()).isEqualTo(1)

            now += 29
            assertThat(get()).isEqualTo(200)
            assertThat(renewals.get()).isEqualTo(1)

            now += 1
            assertThat(get()).isEqualTo(200)
            assertThat(renewals.get()).isEqualTo(2)
            assertThat(store.jwt).isEqualTo(expired)
        }

    @Test
    fun `un 401 prouve que la passerelle repond de nouveau et redemande le jeton sans attendre`() {
        val answers = ArrayDeque(listOf<() -> String?>({ throw IOException("timeout") }, { "fresh" }))
        harness(MockResponse().setResponseCode(401), MockResponse(), renewal = { answers.removeFirst()() }) {
            assertThat(get()).isEqualTo(200)

            assertThat(renewals.get()).isEqualTo(2)
            assertThat(server.takeRequest().getHeader("Authorization")).isEqualTo("Bearer $expired")
            assertThat(server.takeRequest().getHeader("Authorization")).isEqualTo("Bearer fresh")
        }
    }

    @Test
    fun `une route d'entree et une identite figee partent sans renouveler`() =
        harness(MockResponse(), MockResponse(), renewal = { "fresh" }) {
            assertThat(get("/api/v1/auth/login")).isEqualTo(200)
            val pinned = request("/api/v1/auth/logout").header("Authorization", "Bearer frozen").build()
            assertThat(send(factory.newCall(pinned)).get(10, TimeUnit.SECONDS)).isEqualTo(200)

            assertThat(renewals.get()).isEqualTo(0)
        }

    @Test
    fun `demander un appel ne lit jamais le coffre des jetons sur le fil de l'ecran`() =
        harness(MockResponse(), MockResponse(), renewal = { "fresh" }) {
            assertThat(get()).isEqualTo(200)
            assertThat(get()).isEqualTo(200)

            assertThat(store.readers).isNotEmpty()
            assertThat(store.readers).doesNotContain(Thread.currentThread())
        }

    @Test
    fun `un appel part meme quand tous les fils d'entree-sortie sont pris`() {
        val release = CountDownLatch(1)
        val busy = CoroutineScope(Dispatchers.IO)
        try {
            harness(MockResponse(), renewal = { "fresh" }) {
                val taken = CountDownLatch(IO_THREADS)
                repeat(IO_THREADS) {
                    busy.launch {
                        taken.countDown()
                        release.await()
                    }
                }
                assertThat(taken.await(10, TimeUnit.SECONDS)).isTrue()

                assertThat(get()).isEqualTo(200)
            }
        } finally {
            release.countDown()
        }
    }

    @Test
    fun `un envoi sous un jeton encore bon ne part pas non plus sous le compte suivant`() {
        val turns = TestCoroutineScheduler()
        harness(MockResponse(), renewal = { "fresh" }, scope = CoroutineScope(StandardTestDispatcher(turns))) {
            now = -100.0
            val answer = send(factory.newCall(request().post("bonjour".toRequestBody()).build()))

            transition.bumpGeneration()
            store.jwt = "jwt-b"
            store.userId = "b"
            turns.runCurrent()

            assertThat(failureOf(answer)).isInstanceOf(SessionEndedDuringRequestException::class.java)
            assertThat(server.requestCount).isEqualTo(0)
        }
    }

    @Test
    fun `fermer la session quittee part toujours, sous son jeton fige`() {
        val turns = TestCoroutineScheduler()
        harness(MockResponse(), renewal = { "fresh" }, scope = CoroutineScope(StandardTestDispatcher(turns))) {
            val pinned = request("/api/v1/auth/logout").header("Authorization", "Bearer frozen").build()
            val answer = send(factory.newCall(pinned))

            transition.bumpGeneration()
            turns.runCurrent()

            assertThat(answer.get(10, TimeUnit.SECONDS)).isEqualTo(200)
            assertThat(server.takeRequest().getHeader("Authorization")).isEqualTo("Bearer frozen")
        }
    }

    @Test
    fun `un appel ne se lance qu'une fois, et le second essai le dit a son appelant`() =
        harness(MockResponse(), renewal = { "fresh" }) {
            val call = factory.newCall(request().build())
            val answer = send(call)

            assertThat(runCatching { send(call) }.exceptionOrNull()).isInstanceOf(IllegalStateException::class.java)
            assertThat(runCatching { call.execute() }.exceptionOrNull()).isInstanceOf(IllegalStateException::class.java)
            assertThat(answer.get(10, TimeUnit.SECONDS)).isEqualTo(200)
            assertThat(server.requestCount).isEqualTo(1)
        }

    private companion object {
        /** Ce que `Dispatchers.IO` fait tourner à la fois. */
        val IO_THREADS = maxOf(64, Runtime.getRuntime().availableProcessors())
    }
}
