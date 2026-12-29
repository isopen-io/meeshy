import Foundation

/// Ce que la passerelle annonce dans `authenticated`, pour CETTE connexion (`SERVER_CAPABILITIES`,
/// `packages/shared/types/socketio-events/auth.ts`). Un jeton absent rend le chemin d'avant : passerelle plus
/// ancienne, ou à plusieurs exemplaires.
struct SocketServedCapabilities: Sendable {
    /// Tout message d'une personne livré par ce socket est déjà marqué remis (#26650).
    static let autoDelivery = "auto-delivery"

    private let tokens = Locked<Set<String>>([])
    private let liveReceipts: LiveReceiptsContinuity
    /// Ce que la liste rapportera d'une absence de cette connexion (#26651).
    private let threads: ServedThreadWindows

    init(liveReceipts: LiveReceiptsContinuity = LiveReceiptsContinuity(), threads: ServedThreadWindows = ServedThreadWindows()) {
        self.liveReceipts = liveReceipts
        self.threads = threads
    }

    /// `authenticated` part une fois les salles rejointes, de toute passerelle : à partir de là, la socket tient les accusés
    /// (#26651). Un refus ne tient rien.
    func learn(_ data: [Any]) {
        let payload = data.first as? [String: Any]
        let isAuthenticated = payload?["success"] as? Bool == true
        let served = isAuthenticated ? payload?["capabilities"] as? [String] : nil
        let announced = Set(served ?? [])
        tokens.mutate { $0 = announced }
        if isAuthenticated { liveReceipts.connected(); threads.connected() } else { interrupted() }
    }

    func forget() {
        tokens.mutate { $0 = [] }
        interrupted()
    }

    private func interrupted() {
        liveReceipts.interrupted()
        threads.disconnected()
    }

    func leftForeground() {
        liveReceipts.leftForeground()
    }

    func serves(_ token: String) -> Bool {
        tokens.read { $0.contains(token) }
    }
}

extension MessageSocketManager {

    public var marksDeliveredItself: Bool { served.serves(SocketServedCapabilities.autoDelivery) }

    /// `authenticated` : la connexion apprend ce que la passerelle sert, et redit l'état « premier plan » refusé
    /// avant l'authentification (`AppStatePresenceReporter`).
    var capabilityRoutes: [SocketInboundRoute] {
        [.raw(.authenticated) { [served, appState] data in
            served.learn(data)
            appState.authenticated(data)
        }]
    }
}
