import Foundation
import SocketIO

/// Ce que la passerelle annonce dans `authenticated`, pour CETTE connexion (`SERVER_CAPABILITIES`,
/// `packages/shared/types/socketio-events/auth.ts`). Un jeton absent rend le chemin d'avant : passerelle plus
/// ancienne, ou à plusieurs exemplaires.
struct SocketServedCapabilities: Sendable {
    /// Tout message d'une personne livré par ce socket est déjà marqué remis (#26650).
    static let autoDelivery = "auto-delivery"

    private let tokens = Locked<Set<String>>([])

    func learn(_ data: [Any]) {
        let payload = data.first as? [String: Any]
        let served = payload?["success"] as? Bool == true ? payload?["capabilities"] as? [String] : nil
        let announced = Set(served ?? [])
        tokens.mutate { $0 = announced }
    }

    func forget() {
        tokens.mutate { $0 = [] }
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
        [.raw(.authenticated) { [served, appState, weak self] data in
            served.learn(data)
            appState.authenticated(data, on: self?.socket)
        }]
    }
}
