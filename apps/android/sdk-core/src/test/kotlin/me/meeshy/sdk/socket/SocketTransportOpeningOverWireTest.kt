package me.meeshy.sdk.socket

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.net.UrlGuardInterceptor
import me.meeshy.sdk.network.InMemoryNetworkPathSource
import okhttp3.OkHttpClient
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * **Le temps réel tient sur un réseau qui bloque le WebSocket** (#26648). La vraie fabrique et la vraie bibliothèque
 * Socket.IO contre une passerelle au vrai protocole, sous trois réseaux : celui qui laisse passer le WebSocket, celui qui
 * le refuse, et le proxy qui laisse pendre la montée sans jamais répondre. Mêmes cas que `socket-io-transport.test.ts`.
 *
 * Le client remis à la fabrique porte la garde d'URL des appels REST, comme celui de l'application : elle refuse le
 * `/socket.io/` du long-polling pour son slash final.
 *
 * Sous Robolectric pour le seul `org.json` : la bibliothèque y lit la charge de l'accusé de connexion.
 */
@RunWith(RobolectricTestRunner::class)
class SocketTransportOpeningOverWireTest {

    private val gateway = FakeEngineGateway()
    private val server = MockWebServer().apply { dispatcher = gateway; start() }
    private val network = InMemoryNetworkPathSource()
    private val rest = OkHttpClient.Builder().addInterceptor(UrlGuardInterceptor()).build()
    private val nominalFactory = IoSocketFactory(rest, network)
    private val hurriedFactory = IoSocketFactory(rest, network, SHORT_GRACE_MS)
    private val opened = CopyOnWriteArrayList<Connection>()

    /** L'arrêt du faux serveur n'est pas le sujet : sous charge il renonce parfois à attendre ses propres fils. */
    @After
    fun tearDown() {
        opened.forEach { it.socket.disconnect() }
        runCatching { server.shutdown() }
    }

    private inner class Connection(factory: SocketFactory = nominalFactory) {
        private val connects = Semaphore(0)
        val refusals = Semaphore(0)
        val socket: RealtimeSocket = factory.create(server.url("/").toString(), mapOf("token" to "t"))

        init {
            opened += this
            socket.on("connect") { connects.release() }
            socket.on("connect_error") { refusals.release() }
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
        gateway.pingMs = 300
        val connection = Connection().awaitConnected()

        gateway.webSocket = Upgrade.REFUSED
        gateway.pingMs = NOMINAL_PING_MS
        connection.awaitConnected()

        assertThat(gateway.openings()).isEqualTo("webSocket=2 polling=1")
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
        /** Assez court pour le témoin, assez long pour qu'une ouverture normale y tienne sur une machine chargée. */
        const val SHORT_GRACE_MS = 1_500L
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
    val upgradeAttempts = Semaphore(0)
    val upgraded = Semaphore(0)

    private val webSocketOpenings = AtomicInteger()
    private val pollingOpenings = AtomicInteger()
    private val pending = ConcurrentHashMap<String, LinkedBlockingQueue<String>>()

    fun openings(): String = "webSocket=${webSocketOpenings.get()} polling=${pollingOpenings.get()}"

    override fun dispatch(request: RecordedRequest): MockResponse {
        val url = requireNotNull(request.requestUrl)
        val sid = url.queryParameter("sid")
        return when {
            url.encodedPath != "/socket.io/" -> MockResponse().setResponseCode(404)
            url.queryParameter("transport") == "websocket" -> answerWebSocket(probing = sid != null)
            sid == null -> openPolling()
            request.method == "POST" -> receive(sid, request.body.readUtf8())
            else -> MockResponse().setBody(pending[sid]?.poll(POLL_MS, TimeUnit.MILLISECONDS) ?: NOOP)
        }
    }

    private fun answerWebSocket(probing: Boolean): MockResponse {
        if (probing) upgradeAttempts.release() else webSocketOpenings.incrementAndGet()
        return when (webSocket) {
            Upgrade.ACCEPTED -> MockResponse().withWebSocketUpgrade(EngineSocket(probing))
            Upgrade.REFUSED -> MockResponse().setResponseCode(400)
            Upgrade.HANGING -> MockResponse().setSocketPolicy(SocketPolicy.NO_RESPONSE)
        }
    }

    private fun openPolling(): MockResponse {
        val sid = "p${pollingOpenings.incrementAndGet()}"
        pending[sid] = LinkedBlockingQueue()
        return MockResponse().setBody(openPacket(sid, """["websocket"]"""))
    }

    private fun receive(sid: String, packets: String): MockResponse {
        if (packets.startsWith(CONNECT)) pending[sid]?.add(CONNECTED)
        return MockResponse().setBody("ok")
    }

    private inner class EngineSocket(private val probing: Boolean) : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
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
        const val CONNECTED = """40{"sid":"n"}"""
    }
}
