import Foundation
import SocketIO

/// L'ouverture d'une session (#26644) : l'écran racine connecte le socket dès son montage, et l'annonce de la session
/// arrive juste après. Rebâtir alors détruisait une poignée de main en cours pour en refaire une identique.
enum SocketSessionLaw {
    static func holdsSession(_ socket: SocketIOClient?, presented: String?, current: String?) -> Bool {
        guard let socket, let current, presented == current else { return false }
        return socket.status == .connected || socket.status == .connecting
    }
}

/// La sonde d'un retour dans l'app (#26647) : `presence:app-state` accusé prouve d'un coup que le réseau, la passerelle
/// et l'authentification de CE socket sont vivants. Un refus, un silence ou une passerelle d'avant l'accusé répondent
/// `false`, et le socket se rebâtit.
enum SocketForegroundProbe {
    static let patience: Double = 2

    static func confirms(_ socket: some SocketAckEmitting, foreground: Bool = true) async -> Bool {
        let ack = await socket.emitWithAck(
            .presenceAppState, ["foreground": foreground] as [String: Any],
            as: SocketAckNoPayload.self, payloadAt: .none, timingOutAfter: patience
        )
        return ack == .accepted(SocketAckNoPayload())
    }
}

extension MessageSocketManager {

    /// Garde le transport déjà ouvert (ou qui s'ouvre) au nom de CE compte ; le rebâtit dans tout autre cas.
    public func openForSession() {
        guard !SocketSessionLaw.holdsSession(socket, presented: handshakeToken, current: APIClient.shared.authToken) else { return }
        forceReconnect()
    }

    /// Le socket gardé pendant un court passage en arrière-plan répond-il encore ? La sonde redit l'état que l'app a
    /// déclaré (`AppStatePresenceReporter`), jamais « premier plan » d'office : elle a pu repartir entre-temps.
    public func confirmsForeground() async -> Bool {
        guard isConnected, let socket, socket.status == .connected, let foreground = appState.declared else { return false }
        return await SocketForegroundProbe.confirms(socket, foreground: foreground)
    }
}

extension SocialSocketManager {

    /// Jumeau de `MessageSocketManager.openForSession`.
    public func openForSession() {
        guard !SocketSessionLaw.holdsSession(socket, presented: handshakeToken, current: APIClient.shared.authToken) else { return }
        forceReconnect()
    }

    /// Le socket social n'a pas été suspendu et son moteur tient encore son battement. Il n'a pas de sonde à lui : il
    /// partage le réseau et la passerelle que celle du socket des messages vient de prouver.
    public var isTransportOpen: Bool { isConnected && socket?.status == .connected }
}
