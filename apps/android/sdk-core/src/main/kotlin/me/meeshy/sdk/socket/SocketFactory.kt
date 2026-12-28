package me.meeshy.sdk.socket

import io.socket.client.IO
import io.socket.client.Socket
import me.meeshy.sdk.model.socket.SocketTransportOpening
import me.meeshy.sdk.net.CertificatePinInterceptor
import me.meeshy.sdk.net.ClientInfoInterceptor
import me.meeshy.sdk.network.NetworkPathSource
import okhttp3.Authenticator
import okhttp3.Call
import okhttp3.ConnectionPool
import okhttp3.Dispatcher
import okhttp3.EventListener
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.net.URI
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import javax.inject.Inject
import javax.inject.Singleton

/** Ce que [SocketManager] attend d'une socket : le strict nécessaire, sans type Socket.IO exposé. */
interface RealtimeSocket {
    val isConnected: Boolean
    fun on(event: String, listener: (Array<Any>) -> Unit)

    /** Retire TOUS les écouteurs : une socket fermée ne livre plus rien. */
    fun removeAllListeners()
    fun connect()
    fun disconnect()

    /** Coupe la boucle de reconnexion propre au transport (une socket retirée ne réessaie plus). */
    fun stopReconnecting() = Unit

    fun emit(event: String, data: JSONObject)
    fun emit(event: String, data: JSONObject, ack: (Array<Any>) -> Unit)
}

/** Fabrique injectable : le gestionnaire se teste sans transport. */
fun interface SocketFactory {
    fun create(url: String, auth: Map<String, Any>): RealtimeSocket
}

/**
 * La vraie fabrique : le client OkHttp PARTAGÉ avec REST porte la poignée de main, donc la même vérification du
 * certificat du serveur. OkHttp n'appelle aucun intercepteur réseau pour un WebSocket : ce sont les empreintes posées sur
 * le client lui-même qui le refusent, dès la connexion TLS et avant que le jeton ne parte.
 *
 * WebSocket d'abord, long-polling en repli (#26648) : la loi est [SocketTransportOpening], [SocketTransportSteering] la
 * branche sur chaque socket, et la fabrique garde ce qu'elles apprennent du réseau.
 */
@Singleton
class IoSocketFactory internal constructor(
    private val client: OkHttpClient,
    private val network: NetworkPathSource,
    private val handshakeGraceMs: Long,
) : SocketFactory {
    @Inject
    constructor(
        client: OkHttpClient,
        network: NetworkPathSource,
    ) : this(client, network, SocketTransportOpening.HANDSHAKE_GRACE_MS)

    private val memory = AtomicReference(SocketTransportOpening())

    /**
     * Une WebSocket reste muette entre deux pings : le délai de lecture REST la tuerait. Le délai d'APPEL, lui, ne court
     * que jusqu'à son ouverture : un proxy qui laisse pendre la montée ne garde ni fil ni connexion.
     *
     * Il s'ouvre à l'adresse demandée ou pas du tout : la passerelle ne le renvoie jamais ailleurs, et l'épinglage du
     * serveur ne juge que cette adresse.
     */
    private val webSockets: OkHttpClient by lazy {
        client.newBuilder()
            .readTimeout(0, TimeUnit.MILLISECONDS)
            .callTimeout(handshakeGraceMs, TimeUnit.MILLISECONDS)
            .followRedirects(false)
            .followSslRedirects(false)
            .build()
    }

    /**
     * Le long-polling n'est pas du REST : la garde d'URL refuserait le slash final de `/socket.io/`, le journal des
     * lenteurs noterait chaque attente et une requête pendante prendrait un des cinq appels simultanés de l'API.
     * Le jeton voyage dans la charge de la poignée de main : elle ne suit aucune redirection, comme le WebSocket. Le pool
     * et l'épinglage du serveur restent.
     *
     * L'identité de l'appareil reste aussi : c'est à elle, lue à la première requête, que la passerelle reconnaît un
     * appareil en appel (#26712). Sans elle, il reviendrait d'une coupure comme un autre et perdrait son propre appel.
     */
    private val polling: OkHttpClient by lazy {
        client.newBuilder()
            .apply { interceptors().retainAll { it is ClientInfoInterceptor || it is CertificatePinInterceptor } }
            .dispatcher(Dispatcher())
            .authenticator(Authenticator.NONE)
            .eventListener(EventListener.NONE)
            .readTimeout(POLLING_READ_TIMEOUT_MS, TimeUnit.MILLISECONDS)
            .followRedirects(false)
            .followSslRedirects(false)
            .build()
    }

    /**
     * Une attente emporte ce que la passerelle lui rend. Rejouée en silence par OkHttp quand sa connexion meurt, elle
     * recevrait la SUITE : le message coupé manquerait sans déconnexion, donc sans rattrapage. Elle échoue alors, et la
     * socket se reconnecte. Sa connexion ne sert qu'aux attentes, qui s'enchaînent : prise dans le pool commun, elle
     * aurait pu rester libre jusqu'à ce que le réseau la ferme, et chaque attente partie dessus couperait le temps réel.
     * L'ouverture et les émissions gardent ce pool et la reprise d'OkHttp.
     */
    private val pollingCalls: Call.Factory by lazy {
        val waits = polling.newBuilder()
            .retryOnConnectionFailure(false)
            .connectionPool(ConnectionPool(1, IDLE_WAIT_CONNECTION_S, TimeUnit.SECONDS))
            .build()
        Call.Factory { request -> (if (request.isPollingWait()) waits else polling).newCall(request) }
    }

    private fun Request.isPollingWait(): Boolean = method == "GET" && url.queryParameter("sid") != null

    override fun create(url: String, auth: Map<String, Any>): RealtimeSocket {
        // Le champ Options.auth est typé Map<String, String>, mais la poignée de main le sérialise
        // en JSON : l'objet `client` imbriqué y passe tel quel.
        @Suppress("UNCHECKED_CAST")
        val handshake = auth as Map<String, String>
        val opts = IO.Options().apply {
            this.auth = handshake
            forceNew = true
            reconnection = true
            reconnectionAttempts = Int.MAX_VALUE
            reconnectionDelay = 1_000L
            reconnectionDelayMax = 30_000L
            callFactory = pollingCalls
            webSocketFactory = webSockets
        }
        val socket = IO.socket(URI.create(url), opts)
        val steering = SocketTransportSteering(socket.io(), opts, memory, { network.snapshot.value }, handshakeGraceMs)
        steering.bind()
        return IoRealtimeSocket(socket, steering)
    }

    private companion object {
        /** La passerelle rend une attente au plus tard à son ping (25 s) ; la bibliothèque en laisse 60. */
        const val POLLING_READ_TIMEOUT_MS = 60_000L

        /** Deux attentes se suivent aussitôt : une connexion libre plus longtemps n'a plus d'attente à porter. */
        const val IDLE_WAIT_CONNECTION_S = 5L
    }
}

internal class IoRealtimeSocket(
    private val socket: Socket,
    private val steering: SocketTransportSteering,
) : RealtimeSocket {
    override val isConnected: Boolean get() = socket.connected()

    override fun on(event: String, listener: (Array<Any>) -> Unit) {
        socket.on(event) { args -> listener(args) }
    }

    override fun removeAllListeners() {
        socket.off()
    }

    override fun connect() {
        socket.connect()
    }

    override fun disconnect() {
        steering.settle()
        socket.disconnect()
    }

    override fun stopReconnecting() {
        steering.settle()
        socket.io().reconnection(false)
    }

    override fun emit(event: String, data: JSONObject) {
        socket.emit(event, data)
    }

    override fun emit(event: String, data: JSONObject, ack: (Array<Any>) -> Unit) {
        socket.emit(event, arrayOf(data)) { args -> ack(args) }
    }
}
