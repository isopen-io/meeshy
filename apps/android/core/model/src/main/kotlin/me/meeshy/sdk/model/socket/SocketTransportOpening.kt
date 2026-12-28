package me.meeshy.sdk.model.socket

import me.meeshy.sdk.model.ConnectionType
import me.meeshy.sdk.model.NetworkPathSnapshot

/** Le transport par lequel une poignée de main COMMENCE (miroir de `SocketTransportMode`, iOS). */
public enum class SocketTransportMode {
    /** Une seule ouverture WebSocket, aucun aller-retour HTTP. */
    WEB_SOCKET,

    /** Long-polling, puis montée automatique en WebSocket quand le réseau la laisse passer. */
    POLLING_FIRST,
}

/**
 * La loi d'ouverture de la socket (#26648, miroir de `SocketTransportMemory`, iOS, et de `preferWebSocket`, web) :
 * WebSocket d'abord ; sans réponse dans [HANDSHAKE_GRACE_MS], ou refusé, l'ouverture suivante commence en long-polling.
 *
 * Le blocage se retient par TYPE d'interface, comme sur iOS, et en mémoire seulement. Le WebSocket reste retenté à chaque
 * connexion, par la montée depuis le long-polling ; dès qu'il s'ouvre, le blocage est oublié et la reconnexion suivante
 * repart directement en WebSocket.
 *
 * Un échec n'accuse le WebSocket que si le réseau était là du début à la fin : hors ligne, ou quand le Wi-Fi laisse la
 * place au cellulaire pendant l'ouverture, il ne dit rien de lui. « Là » veut dire « un réseau porte le trafic, VPN
 * compris », pas « Android l'a validé » : un pare-feu qui bloque la validation est justement de ceux qui bloquent le
 * WebSocket.
 */
public data class SocketTransportOpening(private val blockedOn: Set<ConnectionType> = emptySet()) {

    public fun mode(path: NetworkPathSnapshot): SocketTransportMode =
        if (path.connectionType in blockedOn) SocketTransportMode.POLLING_FIRST else SocketTransportMode.WEB_SOCKET

    public fun webSocketUnanswered(openedOn: NetworkPathSnapshot, now: NetworkPathSnapshot): SocketTransportOpening =
        if (openedOn.isAbsent() || now.isAbsent() || openedOn.connectionType != now.connectionType) {
            this
        } else {
            copy(blockedOn = blockedOn + now.connectionType)
        }

    public fun webSocketOpened(path: NetworkPathSnapshot): SocketTransportOpening = copy(blockedOn = blockedOn - path.connectionType)

    private fun NetworkPathSnapshot.isAbsent(): Boolean = !reachesInternet && connectionType == ConnectionType.UNKNOWN

    public companion object {
        /** Le temps laissé à un WebSocket pour s'ouvrir (`SocketTransportOpening.handshakeGrace`, iOS). */
        public const val HANDSHAKE_GRACE_MS: Long = 6_000L
    }
}
