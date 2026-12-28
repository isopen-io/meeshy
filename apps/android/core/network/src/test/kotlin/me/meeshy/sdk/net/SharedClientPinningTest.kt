package me.meeshy.sdk.net

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.net.CertificatePinPolicy
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.After
import org.junit.Assert.assertThrows
import org.junit.Test
import java.io.IOException
import java.util.Base64
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import javax.net.ssl.SSLPeerUnverifiedException

/**
 * **Le WebSocket vérifie le certificat du serveur comme les appels REST** (#26648) : le client PARTAGÉ contre un serveur
 * TLS que le système accepte. Seule l'empreinte attendue change d'un cas à l'autre.
 */
class SharedClientPinningTest {

    private val held = HeldCertificate.Builder().commonName("gate.test").addSubjectAlternativeName(HOST).build()
    private val trusted = HandshakeCertificates.Builder().addTrustedCertificate(held.certificate).build()
    private val expected = CertificatePinning.spkiSha256Base64(held.certificate)!!
    private val journal = CopyOnWriteArrayList<String>()
    private val secured = MockWebServer().apply {
        useHttps(HandshakeCertificates.Builder().heldCertificate(held).build().sslSocketFactory(), false)
        start()
    }

    @After
    fun tearDown() {
        secured.shutdown()
    }

    private fun policy(current: Set<String>, backup: Set<String> = emptySet(), expiresAt: Long = Long.MAX_VALUE) =
        CertificatePinPolicy(setOf(HOST), current, backup, expiresAt)

    private fun pinned(
        policy: CertificatePinPolicy,
        vararg others: HttpClientContributor,
        clock: () -> Long = { NOW },
    ): OkHttpClient = HttpClientAssembler.build(
        listOf(CertificatePinnerContributor.of(policy, clock, sink = { journal += it }), *others),
        OkHttpClient.Builder().sslSocketFactory(trusted.sslSocketFactory(), trusted.trustManager),
    )

    /** `null` quand le WebSocket s'ouvre, sinon ce qui l'en a empêché. */
    private fun OkHttpClient.webSocketRefusal(url: String = "wss://$HOST:${secured.port}/socket.io/"): Throwable? {
        val outcomes = LinkedBlockingQueue<Result<Unit>>()
        val socket = newWebSocket(
            Request.Builder().url(url).build(),
            object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    outcomes += Result.success(Unit)
                }

                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                    outcomes += Result.failure(t)
                }
            },
        )
        val outcome = checkNotNull(outcomes.poll(WAIT_S, TimeUnit.SECONDS)) { "ni ouverture ni refus" }
        socket.cancel()
        return outcome.exceptionOrNull()
    }

    private fun OkHttpClient.get() = newCall(Request.Builder().url("https://$HOST:${secured.port}/").build()).execute()

    private fun webSocketUpgrade() = MockResponse().withWebSocketUpgrade(object : WebSocketListener() {})

    private fun acceptWebSocket() = secured.enqueue(webSocketUpgrade())

    /** Le même hôte, sans TLS, prêt à répondre [answer]. */
    private fun withClearServer(answer: MockResponse, block: (MockWebServer) -> Unit) {
        val clear = MockWebServer().apply {
            enqueue(answer)
            start()
        }
        try {
            block(clear)
        } finally {
            clear.shutdown()
        }
    }

    @Test
    fun `un WebSocket vers un serveur dont le certificat n'est pas celui attendu ne s'ouvre pas, et rien ne lui parvient`() {
        acceptWebSocket()

        val refusal = pinned(policy(setOf(OTHER_PIN))).webSocketRefusal()

        assertThat(refusal).isInstanceOf(SSLPeerUnverifiedException::class.java)
        assertThat(secured.requestCount).isEqualTo(0)
    }

    @Test
    fun `le meme client refuse aussi l'appel REST`() {
        secured.enqueue(MockResponse().setBody("ok"))
        val client = pinned(policy(setOf(OTHER_PIN)))

        assertThrows(SSLPeerUnverifiedException::class.java) { client.get() }

        assertThat(secured.requestCount).isEqualTo(0)
    }

    /**
     * Le refus natif d'OkHttp recopie la chaîne du serveur dans son message, et l'écran d'erreur lit ce message : ni
     * l'épinglage, ni le journal des requêtes, ni l'appelant ne la reçoivent.
     */
    @Test
    fun `le refus d'un WebSocket s'ecrit une fois, et tait la chaine du serveur`() {
        acceptWebSocket()
        val requestLog = CopyOnWriteArrayList<String>()
        val logging = HttpClientContributor.of("logging", HttpPriority.LOGGING) {
            it.addInterceptor { chain ->
                try {
                    chain.proceed(chain.request())
                } catch (failure: IOException) {
                    requestLog += failure.stackTraceToString()
                    throw failure
                }
            }
        }

        val refusal = checkNotNull(pinned(policy(setOf(OTHER_PIN)), logging).webSocketRefusal())

        assertThat(journal).hasSize(1)
        assertThat(journal.single()).contains(HOST)
        assertThat(requestLog).hasSize(1)
        (journal + requestLog + refusal.stackTraceToString()).forEach { trace ->
            assertThat(trace).doesNotContain(expected)
            assertThat(trace).doesNotContain("gate.test")
        }
    }

    @Test
    fun `l'empreinte attendue, courante ou de secours, laisse ouvrir le WebSocket`() {
        listOf(policy(current = setOf(expected)), policy(current = setOf(OTHER_PIN), backup = setOf(expected))).forEach { accepted ->
            acceptWebSocket()

            assertThat(pinned(accepted).webSocketRefusal()).isNull()
        }

        assertThat(journal).isEmpty()
    }

    @Test
    fun `sans empreinte pour cet hote, la validation du systeme suffit au WebSocket`() {
        val elsewhere = CertificatePinPolicy(setOf("gate.meeshy.me"), setOf(OTHER_PIN), emptySet(), Long.MAX_VALUE)
        listOf(policy(current = emptySet()), elsewhere).forEach { unconfigured ->
            acceptWebSocket()

            assertThat(pinned(unconfigured).webSocketRefusal()).isNull()
        }
    }

    @Test
    fun `des empreintes expirees laissent ouvrir le WebSocket, et le journal le dit une fois`() {
        acceptWebSocket()

        assertThat(pinned(policy(setOf(OTHER_PIN), expiresAt = NOW)).webSocketRefusal()).isNull()

        assertThat(journal.single()).contains("expired")
    }

    /**
     * Les empreintes posées sur le client ne changent plus une fois qu'il est bâti. Un étage qui relirait l'heure dirait
     * « expiré, on laisse passer » pendant que l'autre refuse, et rendrait à l'écran le refus natif avec la chaîne.
     */
    @Test
    fun `des empreintes qui expirent en cours de route restent exigees partout jusqu'au prochain demarrage`() {
        acceptWebSocket()
        val now = AtomicLong(NOW)
        val client = pinned(policy(setOf(OTHER_PIN), expiresAt = NOW + 1), clock = now::get)
        now.set(NOW + 1)

        val refusals = listOf(
            checkNotNull(client.webSocketRefusal()),
            assertThrows(SSLPeerUnverifiedException::class.java) { client.get() },
        )

        refusals.forEach { assertThat(it.stackTraceToString()).doesNotContain(expected) }
        assertThat(journal).hasSize(2)
        journal.forEach { assertThat(it).doesNotContain("expired") }
        assertThat(secured.requestCount).isEqualTo(0)
    }

    /** L'épinglage s'ajoute à la validation du système, il ne la remplace pas. */
    @Test
    fun `l'empreinte attendue ne fait pas accepter un certificat que le systeme refuse`() {
        acceptWebSocket()
        val untrusting = HttpClientAssembler.build(listOf(CertificatePinnerContributor.of(policy(setOf(expected)), sink = {})))

        assertThat(untrusting.webSocketRefusal()).isNotNull()
        assertThat(secured.requestCount).isEqualTo(0)
    }

    @Test
    fun `un WebSocket en clair ne part jamais vers un hote epingle`() {
        withClearServer(webSocketUpgrade()) { clear ->
            val refusal = pinned(policy(setOf(expected))).webSocketRefusal("ws://$HOST:${clear.port}/socket.io/")

            assertThat(refusal).isInstanceOf(SSLPeerUnverifiedException::class.java)
            assertThat(clear.requestCount).isEqualTo(0)
        }
    }

    /** Le premier saut est conforme : seul l'étage de la connexion voit le second, que ni TLS ni empreinte ne gardent. */
    @Test
    fun `un appel REST renvoye en clair vers l'hote epingle s'arrete avant de partir`() {
        withClearServer(MockResponse().setBody("en clair")) { clear ->
            secured.enqueue(MockResponse().setResponseCode(302).setHeader("Location", "http://$HOST:${clear.port}/"))
            val client = pinned(policy(setOf(expected)))

            assertThrows(SSLPeerUnverifiedException::class.java) { client.get() }

            assertThat(secured.requestCount).isEqualTo(1)
            assertThat(clear.requestCount).isEqualTo(0)
            assertThat(journal).hasSize(1)
        }
    }

    /** L'hôte de départ n'est pas épinglé, et la chaîne du serveur refusé ne remonte pas pour autant. */
    @Test
    fun `un appel REST renvoye vers l'hote epingle s'arrete, s'ecrit une fois et tait la chaine du serveur`() {
        val redirect = MockResponse().setResponseCode(302).setHeader("Location", "https://$HOST:${secured.port}/")
        withClearServer(redirect) { free ->
            val request = Request.Builder().url("http://$FREE_HOST:${free.port}/").build()

            val refusal = assertThrows(SSLPeerUnverifiedException::class.java) {
                pinned(policy(setOf(OTHER_PIN))).newCall(request).execute()
            }

            assertThat(secured.requestCount).isEqualTo(0)
            assertThat(journal).hasSize(1)
            (journal + refusal.stackTraceToString()).forEach { trace ->
                assertThat(trace).doesNotContain(expected)
                assertThat(trace).doesNotContain("gate.test")
            }
        }
    }

    /** Sans épinglage actif, un refus de la validation du système garde son explication. */
    @Test
    fun `sans empreinte, un refus du systeme n'est pas annonce comme un refus d'epinglage`() {
        val request = Request.Builder().url("https://$FREE_HOST:${secured.port}/").build()

        listOf(policy(current = emptySet()), policy(setOf(OTHER_PIN), expiresAt = NOW)).forEach { inactive ->
            val refusal = assertThrows(SSLPeerUnverifiedException::class.java) { pinned(inactive).newCall(request).execute() }

            assertThat(refusal).isNotInstanceOf(CertificatePinRefusal::class.java)
        }
        assertThat(journal).isEmpty()
    }

    @Test
    fun `Retrofit utilise le client epingle`() {
        val client = pinned(policy(setOf(OTHER_PIN)))
        val retrofit = MeeshyApi.buildRetrofit(MeeshyConfig(), client)
        val replaying = (retrofit.callFactory() as MutationIdCallFactory).delegate as ReplayingCallFactory
        assertThat(replaying.delegate).isSameInstanceAs(client)
        assertThat(client.networkInterceptors.any { it is CertificatePinInterceptor }).isTrue()
    }

    @Test
    fun `le transport de la socket derive du client partage garde l'epinglage`() {
        acceptWebSocket()
        val transport = pinned(policy(setOf(OTHER_PIN))).newBuilder().readTimeout(0, TimeUnit.MILLISECONDS).build()

        assertThat(transport.networkInterceptors.any { it is CertificatePinInterceptor }).isTrue()
        assertThat(transport.webSocketRefusal()).isInstanceOf(SSLPeerUnverifiedException::class.java)
        assertThat(secured.requestCount).isEqualTo(0)
    }

    @Test
    fun `la politique de production epingle production et staging seulement`() {
        assertThat(GatewayPins.POLICY.pinnedHosts).containsExactly("gate.meeshy.me", "gate.staging.meeshy.me")
    }

    /**
     * Une empreinte illisible empêche l'application de démarrer ; une empreinte lisible sous une autre forme ne correspond à
     * aucun certificat, et refuse toute connexion. La rotation s'arrête ici, pas chez l'utilisateur.
     */
    @Test
    fun `chaque empreinte de production a la forme exacte que l'application compare`() {
        assertThat((GatewayPins.CURRENT + GatewayPins.BACKUP).filterNot(::isExactPin)).isEmpty()
    }

    /** Les listes de production sont encore vides : c'est ici que le contrôle prouve ce qu'il arrête. */
    @Test
    fun `une empreinte mal recopiee ne passe pas le controle`() {
        listOf(expected, OTHER_PIN).forEach { assertThat(isExactPin(it)).isTrue() }

        listOf(
            expected.removeSuffix("="),
            "sha256/$expected",
            "$expected ",
            "$expected\n",
            expected.dropLast(2) + "=",
            "",
        ).forEach { assertThat(isExactPin(it)).isFalse() }
    }

    private companion object {
        /** La forme que rend `CertificatePinning.spkiSha256Base64` : 32 octets en base64, avec son « = » et rien d'autre. */
        fun isExactPin(pin: String): Boolean = runCatching {
            val digest = Base64.getDecoder().decode(pin)
            digest.size == SHA_256_BYTES && Base64.getEncoder().encodeToString(digest) == pin
        }.getOrDefault(false)

        const val HOST = "localhost"

        /** Le même poste, sous un nom qu'aucune politique n'épingle et que le certificat ne porte pas. */
        const val FREE_HOST = "127.0.0.1"

        /** Une empreinte bien formée qui n'est celle d'aucun certificat d'ici. */
        const val OTHER_PIN = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
        const val NOW = 0L
        const val SHA_256_BYTES = 32
        const val WAIT_S = 15L
    }
}
