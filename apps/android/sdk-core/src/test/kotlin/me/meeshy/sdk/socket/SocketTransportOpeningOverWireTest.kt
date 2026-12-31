package me.meeshy.sdk.socket

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.net.CertificatePinPolicy
import me.meeshy.sdk.net.CertificatePinnerContributor
import me.meeshy.sdk.net.CertificatePinning
import me.meeshy.sdk.net.ClientInfoInterceptor
import me.meeshy.sdk.net.ClientInfoProvider
import me.meeshy.sdk.net.HttpClientAssembler
import me.meeshy.sdk.net.UrlGuardInterceptor
import me.meeshy.sdk.network.InMemoryNetworkPathSource
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.json.JSONObject
import org.junit.After
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

/**
 * **Le temps réel tient sur un réseau qui bloque le WebSocket** (#26648). La vraie fabrique et la vraie bibliothèque
 * Socket.IO contre une passerelle au vrai protocole, sous trois réseaux : celui qui laisse passer le WebSocket, celui qui
 * le refuse, et le proxy qui laisse pendre la montée sans jamais répondre. Mêmes cas que `socket-io-transport.test.ts`.
 *
 * Le client remis à la fabrique porte, comme celui de l'application, l'identité de l'appareil et la garde d'URL des
 * appels REST : celle-ci refuse le `/socket.io/` du long-polling pour son slash final.
 *
 * Sous Robolectric pour le seul `org.json` : la bibliothèque y lit la charge de l'accusé de connexion.
 */
@RunWith(RobolectricTestRunner::class)
class SocketTransportOpeningOverWireTest {

    private val gateway = FakeEngineGateway()
    private val server = MockWebServer().apply { dispatcher = gateway; start() }
    private val network = InMemoryNetworkPathSource()
    private val rest = OkHttpClient.Builder()
        .addInterceptor(UrlGuardInterceptor())
        .addInterceptor(ClientInfoInterceptor(ClientInfoProvider()))
        .build()
    private val nominalFactory = IoSocketFactory(rest, network)
    private val hurriedFactory = IoSocketFactory(rest, network, SHORT_GRACE_MS)
    private val opened = CopyOnWriteArrayList<Connection>()

    /** L'arrêt du faux serveur n'est pas le sujet : sous charge il renonce parfois à attendre ses propres fils. */
    @After
    fun tearDown() {
        opened.forEach { it.socket.disconnect() }
        runCatching { server.shutdown() }
    }

    private inner class Connection(factory: SocketFactory = nominalFactory, to: MockWebServer = server) {
        private val connects = Semaphore(0)
        val refusals = Semaphore(0)
        val losses = Semaphore(0)
        val socket: RealtimeSocket = factory.create(to.url("/").toString(), mapOf("token" to "t"))

        init {
            opened += this
            socket.on("connect") { connects.release() }
            socket.on("connect_error") { refusals.release() }
            socket.on("disconnect") { losses.release() }
            socket.connect()
        }

        fun awaitConnected() = apply { assertThat(connects.tryAcquire(WAIT_S, TimeUnit.SECONDS)).isTrue() }
    }

    @Test
    fun `sur un reseau ouvert, une seule ouverture WebSocket et aucun long-polling`() {
        Connection().awaitConnected()

        assertThat(gateway.openings()).isEqualTo("webSocket=1 polling=0")
    }

    @Test
    fun `un WebSocket refuse laisse la place au long-polling`() {
        gateway.webSocket = Upgrade.REFUSED

        val connection = Connection().awaitConnected()

        assertThat(connection.socket.isConnected).isTrue()
        assertThat(gateway.openings()).isEqualTo("webSocket=1 polling=1")
    }

    /**
     * La passerelle reconnaît un appareil en appel à la PREMIÈRE requête de sa socket (`deviceSignatureOf`, #26712), et la
     * montée en WebSocket ne la corrige pas : présenté autrement après une coupure, l'appareil perdrait son propre appel.
     */
    @Test
    fun `l'appareil se presente a l'identique, qu'il ouvre en WebSocket ou en long-polling`() {
        gateway.webSocket = Upgrade.REFUSED

        Connection().awaitConnected()

        assertThat(gateway.openings()).isEqualTo("webSocket=1 polling=1")
        val (direct, fallback) = gateway.deviceSignatures.toList()
        assertThat(direct).endsWith("|android")
        assertThat(fallback).isEqualTo(direct)
    }

    /** Sans l'authentification REST, le jeton n'a plus que la charge pour voyager. */
    @Test
    fun `en long-polling, le jeton part dans la charge et un message arrive`() {
        gateway.webSocket = Upgrade.REFUSED
        val received = LinkedBlockingQueue<String>()
        val connection = Connection()
        connection.socket.on("message:new") { args -> received += (args.first() as JSONObject).getString("content") }
        connection.awaitConnected()

        gateway.push("""42["message:new",{"content":"bonjour"}]""")

        assertThat(gateway.identities).containsExactly("""{"token":"t"}""")
        assertThat(received.poll(WAIT_S, TimeUnit.SECONDS)).isEqualTo("bonjour")
    }

    /**
     * La passerelle a rendu le message, la connexion meurt avant qu'il arrive : la même attente, rejouée sans rien dire,
     * recevrait la suite, et le message manquerait. Une nouvelle connexion, elle, fait rattraper les manqués.
     */
    @Test
    fun `en long-polling, une attente coupee avec son message fait reconnecter au lieu de sauter le message`() {
        gateway.webSocket = Upgrade.REFUSED
        val connection = Connection().awaitConnected()

        gateway.loseNextDelivery()
        gateway.push("""42["message:new",{"content":"perdu"}]""")

        connection.awaitConnected()
        assertThat(connection.losses.availablePermits()).isEqualTo(1)
        assertThat(gateway.openings()).isEqualTo("webSocket=1 polling=2")
    }

    /** Un intermédiaire ferme une connexion restée libre sans prévenir : la requête suivante n'a rien perdu, elle repart. */
    @Test
    fun `en long-polling, une connexion libre fermee en silence ne coupe ni l'ouverture ni une emission`() {
        gateway.webSocket = Upgrade.REFUSED
        gateway.hangsUpWhenIdle = true
        rest.newCall(Request.Builder().url(server.url("/rest")).build()).execute().close()

        val connection = Connection().awaitConnected()
        connection.socket.emit("typing:start", JSONObject())
        assertThat(gateway.emissions.poll(WAIT_S, TimeUnit.SECONDS)).contains("typing:start")
        connection.socket.emit("typing:stop", JSONObject())
        assertThat(gateway.emissions.poll(WAIT_S, TimeUnit.SECONDS)).contains("typing:stop")

        assertThat(connection.refusals.availablePermits()).isEqualTo(1)
        assertThat(connection.losses.availablePermits()).isEqualTo(0)
        assertThat(gateway.openings()).isEqualTo("webSocket=1 polling=1")
    }

    /** La passerelle garde une attente jusqu'à son ping (25 s), plus longtemps qu'aucun appel REST n'attend sa réponse. */
    @Test
    fun `en long-polling, une attente plus longue que le delai de lecture REST ne coupe pas la connexion`() {
        gateway.webSocket = Upgrade.REFUSED
        gateway.holdMs = SHORT_READ_MS * 3
        val impatient = rest.newBuilder().readTimeout(SHORT_READ_MS, TimeUnit.MILLISECONDS).build()

        val connection = Connection(IoSocketFactory(impatient, network)).awaitConnected()

        assertThat(connection.losses.tryAcquire(SHORT_READ_MS * 2, TimeUnit.MILLISECONDS)).isFalse()
        assertThat(gateway.openings()).isEqualTo("webSocket=1 polling=1")
    }

    /** La passerelle ne renvoie jamais une poignée de main ailleurs : une redirection est un refus, et le repli prend la suite. */
    @Test
    fun `un WebSocket renvoye vers une autre adresse n'y va pas, et la connexion s'ouvre en long-polling`() {
        val elsewhere = MockWebServer().apply {
            enqueue(MockResponse().setResponseCode(404))
            start()
        }
        try {
            gateway.webSocketGoesTo = elsewhere.url("/").toString()

            Connection().awaitConnected()

            assertThat(elsewhere.requestCount).isEqualTo(0)
            assertThat(gateway.openings()).isEqualTo("webSocket=1 polling=1")
        } finally {
            elsewhere.shutdown()
        }
    }

    /** La charge de connexion porte le jeton, et un renvoi 307 la ferait repartir entière : la socket se reconnecte à la passerelle. */
    @Test
    fun `une emission en long-polling renvoyee vers une autre adresse n'y va pas, et la socket se reconnecte`() {
        gateway.webSocket = Upgrade.REFUSED
        val elsewhere = MockWebServer().apply {
            enqueue(MockResponse().setBody("ok"))
            start()
        }
        try {
            gateway.nextEmissionGoesTo.set(elsewhere.url("/").toString())

            Connection().awaitConnected()

            assertThat(elsewhere.requestCount).isEqualTo(0)
            assertThat(gateway.openings()).isEqualTo("webSocket=1 polling=2")
        } finally {
            elsewhere.shutdown()
        }
    }

    /** Le proxy qui casse le WebSocket est souvent celui qui présente son propre certificat : le jeton ne lui part pas. */
    @Test
    fun `le long-polling refuse un serveur dont le certificat n'est pas celui attendu`() {
        gateway.webSocket = Upgrade.REFUSED
        val policy = CertificatePinPolicy(
            pinnedHosts = setOf(server.hostName),
            currentPins = setOf(OTHER_PIN),
            backupPins = emptySet(),
            expiresAtEpochMillis = Long.MAX_VALUE,
        )
        val pinned = HttpClientAssembler.build(listOf(CertificatePinnerContributor.of(policy, sink = {})))

        val connection = Connection(IoSocketFactory(pinned, network))

        assertThat(connection.refusals.tryAcquire(2, WAIT_S, TimeUnit.SECONDS)).isTrue()
        assertThat(connection.socket.isConnected).isFalse()
        assertThat(gateway.openings()).endsWith("polling=0")
        assertThat(gateway.identities).isEmpty()
    }

    /**
     * Un serveur TLS que le système accepte : seule l'empreinte attendue décide, sur le WebSocket comme sur son repli, et
     * chaque refus s'écrit au journal.
     */
    @Test
    fun `le temps reel ne s'ouvre qu'avec un serveur au certificat attendu, et rien ne parvient a un autre`() {
        val held = HeldCertificate.Builder().commonName("gate.test").addSubjectAlternativeName(server.hostName).build()
        val trusted = HandshakeCertificates.Builder().addTrustedCertificate(held.certificate).build()
        val secured = MockWebServer().apply {
            useHttps(HandshakeCertificates.Builder().heldCertificate(held).build().sslSocketFactory(), false)
            dispatcher = gateway
            start()
        }
        val journal = CopyOnWriteArrayList<String>()
        fun factory(pin: String): IoSocketFactory {
            val policy = CertificatePinPolicy(setOf(secured.hostName), setOf(pin), emptySet(), Long.MAX_VALUE)
            val pinning = CertificatePinnerContributor.of(policy, sink = { journal += it })
            val base = OkHttpClient.Builder().sslSocketFactory(trusted.sslSocketFactory(), trusted.trustManager)
            return IoSocketFactory(HttpClientAssembler.build(listOf(pinning), base), network)
        }
        try {
            val refused = Connection(factory(OTHER_PIN), to = secured)
            assertThat(refused.refusals.tryAcquire(2, WAIT_S, TimeUnit.SECONDS)).isTrue()
            assertThat(refused.socket.isConnected).isFalse()
            assertThat(gateway.openings()).isEqualTo("webSocket=0 polling=0")
            assertThat(journal.size).isAtLeast(2)
            refused.socket.disconnect()

            Connection(factory(checkNotNull(CertificatePinning.spkiSha256Base64(held.certificate))), to = secured).awaitConnected()
            assertThat(gateway.openings()).isEqualTo("webSocket=1 polling=0")
        } finally {
            opened.forEach { it.socket.disconnect() }
            runCatching { secured.shutdown() }
        }
    }

    @Test
    fun `une montee qui pend sans erreur est quittee apres le delai`() {
        gateway.webSocket = Upgrade.HANGING

        Connection(hurriedFactory).awaitConnected()

        assertThat(gateway.openings()).isEqualTo("webSocket=1 polling=1")
    }

    @Test
    fun `la reconnexion retente le WebSocket sans repayer l'attente, et sa reussite rend l'ouverture directe`() {
        gateway.webSocket = Upgrade.HANGING
        Connection(hurriedFactory).awaitConnected()

        val stillBlocked = Connection(hurriedFactory).awaitConnected()
        assertThat(gateway.openings()).isEqualTo("webSocket=1 polling=2")
        assertThat(gateway.upgradeAttempts.tryAcquire(2, WAIT_S, TimeUnit.SECONDS)).isTrue()
        stillBlocked.socket.disconnect()

        gateway.webSocket = Upgrade.ACCEPTED
        Connection(hurriedFactory).awaitConnected()
        assertThat(gateway.upgraded.tryAcquire(WAIT_S, TimeUnit.SECONDS)).isTrue()
        Connection(hurriedFactory).awaitConnected()

        assertThat(gateway.openings()).isEqualTo("webSocket=2 polling=3")
    }

    @Test
    fun `une connexion perdue sur un reseau devenu bloquant revient par le long-polling`() {
        gateway.pingMs = SHORT_PING_MS
        val connection = Connection().awaitConnected()

        gateway.webSocket = Upgrade.REFUSED
        gateway.pingMs = NOMINAL_PING_MS
        connection.awaitConnected()

        assertThat(gateway.openings()).isEqualTo("webSocket=2 polling=1")
    }

    /** Une fois ouvert, le WebSocket a fait ses preuves : sa coupure ne dit pas que le réseau le bloque. */
    @Test
    fun `un WebSocket ouvert puis coupe par une erreur revient en WebSocket direct`() {
        val connection = Connection().awaitConnected()

        gateway.breakWebSockets()
        connection.awaitConnected()

        assertThat(gateway.openings()).isEqualTo("webSocket=2 polling=0")
    }

    /** Le délai court n'est que pour le WebSocket : le repli garde le temps d'aboutir sur un réseau lent. */
    @Test
    fun `une ouverture en long-polling plus lente que le delai du WebSocket aboutit`() {
        gateway.webSocket = Upgrade.REFUSED
        gateway.openingDelayMs = SHORT_GRACE_MS * 2

        Connection(hurriedFactory).awaitConnected()

        assertThat(gateway.openings()).isEqualTo("webSocket=1 polling=1")
    }

    @Test
    fun `un WebSocket ouvert survit au delai de la poignee de main`() {
        val connection = Connection(hurriedFactory).awaitConnected()

        Thread.sleep(SHORT_GRACE_MS * 2)

        assertThat(connection.socket.isConnected).isTrue()
        assertThat(connection.refusals.availablePermits()).isEqualTo(0)
        assertThat(gateway.openings()).isEqualTo("webSocket=1 polling=0")
    }

    @Test
    fun `hors ligne, un echec ne renonce pas au WebSocket`() {
        network.simulateOffline()
        gateway.webSocket = Upgrade.REFUSED
        val connection = Connection()
        assertThat(connection.refusals.tryAcquire(WAIT_S, TimeUnit.SECONDS)).isTrue()

        gateway.webSocket = Upgrade.ACCEPTED
        network.simulateOnline()
        connection.awaitConnected()

        assertThat(gateway.openings()).isEqualTo("webSocket=2 polling=0")
    }

    @Test
    fun `une socket retiree pendant son ouverture n'accuse pas le reseau`() {
        gateway.webSocket = Upgrade.HANGING
        val retired = Connection(hurriedFactory)
        Thread.sleep(SHORT_GRACE_MS / 3)
        retired.socket.stopReconnecting()
        assertThat(retired.refusals.tryAcquire(WAIT_S, TimeUnit.SECONDS)).isTrue()

        gateway.webSocket = Upgrade.ACCEPTED
        Connection(hurriedFactory).awaitConnected()

        assertThat(gateway.openings()).isEqualTo("webSocket=2 polling=0")
    }

    private companion object {
        /** Une empreinte bien formée qui n'est celle d'aucun certificat d'ici. */
        const val OTHER_PIN = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="

        /** Assez court pour le témoin, assez long pour qu'une ouverture normale y tienne sur une machine chargée. */
        const val SHORT_GRACE_MS = 1_500L

        /** La connexion se perd au double de cette cadence : elle doit d'abord avoir le temps d'aboutir. */
        const val SHORT_PING_MS = 1_000
        const val SHORT_READ_MS = 1_000L
        const val WAIT_S = 15L
    }
}

private const val NOMINAL_PING_MS = 25_000

private enum class Upgrade { ACCEPTED, REFUSED, HANGING }

/** Le moteur de la passerelle, réduit à sa poignée de main : ouverture, montée, connexion à l'espace par défaut. */
private class FakeEngineGateway : Dispatcher() {
    @Volatile
    var webSocket = Upgrade.ACCEPTED

    /** La cadence annoncée à la poignée de main ; ce serveur n'émet aucun ping, donc une cadence courte perd la connexion. */
    @Volatile
    var pingMs = NOMINAL_PING_MS

    /** L'adresse vers laquelle chaque ouverture WebSocket est renvoyée. */
    @Volatile
    var webSocketGoesTo: String? = null

    /** L'adresse vers laquelle la prochaine émission en long-polling est renvoyée, une fois. */
    val nextEmissionGoesTo = AtomicReference<String?>()

    /** Le temps qu'une attente sans rien à rendre est tenue. */
    @Volatile
    var holdMs = POLL_MS

    /** Le temps que met l'ouverture en long-polling à répondre. */
    @Volatile
    var openingDelayMs = 0L

    /** La connexion d'un appel REST ou d'une émission est fermée dès sa réponse, sans être annoncée. */
    @Volatile
    var hangsUpWhenIdle = false
    val upgradeAttempts = Semaphore(0)
    val upgraded = Semaphore(0)

    /** La charge de chaque connexion reçue en long-polling. */
    val identities = CopyOnWriteArrayList<String>()

    /** Chaque événement reçu en long-polling. */
    val emissions = LinkedBlockingQueue<String>()

    /** Ce que la passerelle retient de l'appareil à chaque ouverture, dans l'ordre : le miroir de `deviceSignatureOf`. */
    val deviceSignatures = CopyOnWriteArrayList<String>()

    private val webSocketOpenings = AtomicInteger()
    private val pollingOpenings = AtomicInteger()
    private val pending = ConcurrentHashMap<String, LinkedBlockingQueue<String>>()
    private val losingDelivery = AtomicBoolean()
    private val webSockets = CopyOnWriteArrayList<WebSocket>()

    fun openings(): String = "webSocket=${webSocketOpenings.get()} polling=${pollingOpenings.get()}"

    /** Remet [packet] à chaque connexion en long-polling. */
    fun push(packet: String) = pending.values.forEach { it.add(packet) }

    /** La prochaine attente qui a quelque chose à rendre le consomme, et sa connexion meurt avant la réponse. */
    fun loseNextDelivery() = losingDelivery.set(true)

    /** Envoie une trame illisible sur chaque WebSocket ouvert : la bibliothèque y voit une erreur de transport. */
    fun breakWebSockets() = webSockets.forEach { it.send(UNREADABLE) }

    override fun dispatch(request: RecordedRequest): MockResponse {
        val url = requireNotNull(request.requestUrl)
        val sid = url.queryParameter("sid")
        if (sid == null) deviceSignatures += "${request.getHeader("User-Agent")}|${request.getHeader("X-Meeshy-Platform").orEmpty()}"
        return when {
            url.encodedPath != "/socket.io/" -> MockResponse().setResponseCode(404).freeingItsConnection()
            url.queryParameter("transport") == "websocket" -> answerWebSocket(probing = sid != null)
            sid == null -> openPolling()
            request.method == "POST" -> receive(sid, request.body.readUtf8())
            else -> deliver(sid)
        }
    }

    private fun MockResponse.freeingItsConnection() =
        apply { if (hangsUpWhenIdle) socketPolicy = SocketPolicy.DISCONNECT_AT_END }

    private fun deliver(sid: String): MockResponse {
        val packet = pending[sid]?.poll(holdMs, TimeUnit.MILLISECONDS) ?: return MockResponse().setBody(NOOP)
        if (losingDelivery.compareAndSet(true, false)) return MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST)
        return MockResponse().setBody(packet)
    }

    private fun answerWebSocket(probing: Boolean): MockResponse {
        if (probing) upgradeAttempts.release() else webSocketOpenings.incrementAndGet()
        webSocketGoesTo?.let { return MockResponse().setResponseCode(302).setHeader("Location", it) }
        return when (webSocket) {
            Upgrade.ACCEPTED -> MockResponse().withWebSocketUpgrade(EngineSocket(probing))
            Upgrade.REFUSED -> MockResponse().setResponseCode(400)
            Upgrade.HANGING -> MockResponse().setSocketPolicy(SocketPolicy.NO_RESPONSE)
        }
    }

    private fun openPolling(): MockResponse {
        val sid = "p${pollingOpenings.incrementAndGet()}"
        pending[sid] = LinkedBlockingQueue()
        return MockResponse().setBody(openPacket(sid, """["websocket"]""")).setHeadersDelay(openingDelayMs, TimeUnit.MILLISECONDS)
    }

    private fun receive(sid: String, packets: String): MockResponse {
        nextEmissionGoesTo.getAndSet(null)?.let { return MockResponse().setResponseCode(307).setHeader("Location", it) }
        if (packets.startsWith(CONNECT)) {
            identities += packets.removePrefix(CONNECT)
            pending[sid]?.add(CONNECTED)
        }
        if (packets.startsWith(EVENT)) emissions += packets
        return MockResponse().setBody("ok").freeingItsConnection()
    }

    private inner class EngineSocket(private val probing: Boolean) : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
            webSockets += webSocket
            if (!probing) webSocket.send(openPacket("w", "[]"))
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            when {
                text == "2probe" -> webSocket.send("3probe")
                text == "5" -> upgraded.release()
                text.startsWith(CONNECT) -> webSocket.send(CONNECTED)
            }
        }
    }

    private fun openPacket(sid: String, upgrades: String): String =
        """0{"sid":"$sid","upgrades":$upgrades,"pingInterval":$pingMs,"pingTimeout":$pingMs,"maxPayload":1000000}"""

    private companion object {
        const val POLL_MS = 100L
        const val NOOP = "6"
        const val CONNECT = "40"
        const val EVENT = "42"
        const val UNREADABLE = "?"
        const val CONNECTED = """40{"sid":"n"}"""
    }
}
