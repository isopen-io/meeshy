package me.meeshy.sdk.socket

import io.socket.client.Manager
import io.socket.engineio.client.Transport
import io.socket.engineio.client.transports.Polling
import io.socket.engineio.client.transports.WebSocket
import me.meeshy.sdk.model.NetworkPathSnapshot
import me.meeshy.sdk.model.socket.SocketTransportMode
import me.meeshy.sdk.model.socket.SocketTransportOpening
import java.util.concurrent.atomic.AtomicReference

/**
 * Applique [SocketTransportOpening] à UNE socket : chaque ouverture, la première comme celles de la boucle de Socket.IO,
 * relit la loi et pose le transport à prendre (#26648). La bibliothèque relit [options] à chaque ouverture, mais ne change
 * jamais de transport d'elle-même : sans cela, un réseau qui bloque le WebSocket la ferait réessayer sans fin.
 *
 * [memory] appartient à la fabrique : ce qu'une socket apprend du réseau sert à la suivante.
 */
internal class SocketTransportSteering(
    private val manager: Manager,
    private val options: Manager.Options,
    private val memory: AtomicReference<SocketTransportOpening>,
    private val path: () -> NetworkPathSnapshot,
    private val handshakeGraceMs: Long,
) {
    /** Le réseau sous lequel un WebSocket attend sa réponse ; `null` quand il n'y a rien à surveiller. */
    @Volatile
    private var awaitingOn: NetworkPathSnapshot? = null

    @Volatile
    private var settled = false

    fun bind() {
        manager.on(Manager.EVENT_RECONNECT_ATTEMPT) { aim() }
        manager.on(Manager.EVENT_TRANSPORT) { args -> watchFirstFrame(args.firstOrNull() as? Transport) }
        manager.on(Manager.EVENT_ERROR) { onError() }
        aim()
    }

    /** La socket est retirée ou fermée : ce qu'elle rate encore ne dit plus rien du réseau. */
    fun settle() {
        settled = true
    }

    private fun aim() {
        val opening = path()
        val direct = memory.get().mode(opening) == SocketTransportMode.WEB_SOCKET
        options.transports = if (direct) arrayOf(WebSocket.NAME) else arrayOf(Polling.NAME, WebSocket.NAME)
        manager.timeout(if (direct) handshakeGraceMs else POLLING_TIMEOUT_MS)
        awaitingOn = opening.takeIf { direct }
    }

    /** La première trame reçue, à l'ouverture directe comme à la montée, prouve que ce réseau laisse passer le WebSocket. */
    private fun watchFirstFrame(transport: Transport?) {
        if (transport?.name != WebSocket.NAME) return
        transport.once(Transport.EVENT_PACKET) {
            awaitingOn = null
            memory.updateAndGet { it.webSocketOpened(path()) }
        }
    }

    /** Une erreur d'une connexion déjà ouverte n'est pas un échec d'ouverture : rien n'attend plus. */
    private fun onError() {
        val openedOn = awaitingOn?.takeUnless { settled } ?: return
        awaitingOn = null
        memory.updateAndGet { it.webSocketUnanswered(openedOn = openedOn, now = path()) }
    }

    private companion object {
        /** Le délai de connexion par défaut de Socket.IO, rendu au long-polling. */
        const val POLLING_TIMEOUT_MS = 20_000L
    }
}
