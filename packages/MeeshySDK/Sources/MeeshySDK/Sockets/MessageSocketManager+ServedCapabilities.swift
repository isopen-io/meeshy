import Foundation

/// Ce que la passerelle annonce dans `authenticated`, pour CETTE connexion (`SERVER_CAPABILITIES`,
/// `packages/shared/types/socketio-events/auth.ts`). Un jeton absent rend le chemin d'avant : passerelle plus
/// ancienne, ou à plusieurs exemplaires.
struct SocketServedCapabilities: Sendable {
    /// Tout message d'une personne livré par ce socket est déjà marqué remis (#26650).
    static let autoDelivery = "auto-delivery"

    private let tokens = Locked<Set<String>>([])
    /// Les fenêtres de messages que cette connexion tient à jour (#26651) : elles vivent et meurent avec elle.
    private let windows: HeldMessageWindows
    /// Ce que la liste rapportera d'une absence de cette connexion (#26651).
    private let threads: ServedThreadWindows

    init(windows: HeldMessageWindows = HeldMessageWindows(), threads: ServedThreadWindows = ServedThreadWindows()) {
        self.windows = windows
        self.threads = threads
    }

    func learn(_ data: [Any]) {
        let payload = data.first as? [String: Any]
        let isAuthenticated = payload?["success"] as? Bool == true
        let served = isAuthenticated ? payload?["capabilities"] as? [String] : nil
        if isAuthenticated { windows.connected(); threads.connected() } else { leave() }
        let announced = Set(served ?? [])
        tokens.mutate { $0 = announced }
    }

    func forget() {
        tokens.mutate { $0 = [] }
        leave()
    }

    private func leave() {
        windows.disconnected()
        threads.disconnected()
    }

    func serves(_ token: String) -> Bool {
        tokens.read { $0.contains(token) }
    }
}

extension MessageSocketManager {

    public var marksDeliveredItself: Bool { served.serves(SocketServedCapabilities.autoDelivery) }

    var capabilityRoutes: [SocketInboundRoute] {
        [.raw(.authenticated) { [served] data in served.learn(data) }]
    }
}
