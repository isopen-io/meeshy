import Combine
import Foundation
import MeeshyE2EE

/// Ce que le fil dit d'un contact dont quelque chose a changé (#13196, #24342).
nonisolated enum EndToEndPeerSecurityNotice: Equatable, Sendable {
    /// La clé d'un appareil déjà connu a été remplacée.
    case keyChanged
    /// Un appareil s'est ajouté à ceux qu'on lui connaissait.
    case deviceAdded
}

/// Le contact dont le fil suit les changements, et dont le bandeau ouvre le
/// numéro de sécurité (#12520) : celui d'un tête-à-tête chiffré de bout en
/// bout, pour le compte qui y écrit. Rien hors de là.
nonisolated struct EndToEndPeerVerificationTarget: Equatable, Sendable {
    let peerUserId: String
    let account: String

    static func of(sealsEndToEnd: Bool, isDirect: Bool, peerUserId: String?, account: String) -> EndToEndPeerVerificationTarget? {
        guard sealsEndToEnd, isDirect, let peerUserId, !peerUserId.isEmpty, !account.isEmpty else { return nil }
        return EndToEndPeerVerificationTarget(peerUserId: peerUserId, account: account)
    }
}

/// Le bandeau de sécurité se montre dans un tête-à-tête chiffré de bout en
/// bout dont le pair a un changement NON LU, et seulement là. Une clé remplacée
/// l'emporte sur un appareil ajouté : c'est elle qu'un imposteur produit sous
/// un appareil déjà connu.
enum EndToEndPeerSecurityBannerRule {
    static func notice(sealsEndToEnd: Bool, isDirect: Bool, unread: [E2EEPeerIdentityChange]) -> EndToEndPeerSecurityNotice? {
        guard sealsEndToEnd, isDirect, !unread.isEmpty else { return nil }
        return unread.contains { $0.kind == .keyReplaced } ? .keyChanged : .deviceAdded
    }

    static func title(_ notice: EndToEndPeerSecurityNotice, peerName: String?) -> String {
        let name = PeerFirstName.of(peerName)
        switch notice {
        case .keyChanged: return keyChangedTitle(name)
        case .deviceAdded: return deviceAddedTitle(name)
        }
    }

    private static func keyChangedTitle(_ name: String) -> String {
        guard !name.isEmpty else {
            return String(localized: "conversation.e2ee.securityKeyChanged.titleAnonymous",
                          defaultValue: "La clé de sécurité de votre correspondant a changé",
                          bundle: .main)
        }
        return String(localized: "conversation.e2ee.securityKeyChanged.title",
                      defaultValue: "La clé de sécurité de \(name) a changé",
                      bundle: .main)
    }

    private static func deviceAddedTitle(_ name: String) -> String {
        guard !name.isEmpty else {
            return String(localized: "conversation.e2ee.deviceAdded.titleAnonymous",
                          defaultValue: "Votre correspondant a ajouté un nouvel appareil",
                          bundle: .main)
        }
        return String(localized: "conversation.e2ee.deviceAdded.title",
                      defaultValue: "\(name) a ajouté un nouvel appareil",
                      bundle: .main)
    }
}

/// Les changements non lus du pair du fil ouvert. « Compris » ne marque lu que
/// ce qui était AFFICHÉ : un changement survenu depuis reste à lire, et le
/// bandeau reste.
final class EndToEndPeerSecurityAlertModel: ObservableObject {
    @Published private(set) var unread: [E2EEPeerIdentityChange] = []
    /// Bat, sur le fil principal, quand le coffre a pu apprendre un changement.
    let revisions: AnyPublisher<Void, Never>

    private let security: any EndToEndPeerSecurityProviding
    private var peerUserId = ""
    private var account = ""

    init(security: any EndToEndPeerSecurityProviding = EndToEndMessagingRuntime.shared) {
        self.security = security
        self.revisions = security.securityRevisions.receive(on: DispatchQueue.main).eraseToAnyPublisher()
    }

    nonisolated deinit {}

    /// Suit ce pair, pour ce compte, et lit ce qui n'est pas lu.
    func follow(peerUserId: String, account: String) async {
        if peerUserId != self.peerUserId || account != self.account { publish([]) }
        self.peerUserId = peerUserId
        self.account = account
        await refresh()
    }

    func refresh() async {
        let (peer, owner) = (peerUserId, account)
        guard !peer.isEmpty, !owner.isEmpty else { return publish([]) }
        let read = await security.unreadSecurityChanges(of: peer, as: owner)
        guard peer == peerUserId, owner == account else { return }
        publish(read)
    }

    /// L'utilisateur a lu ce que le bandeau montrait.
    func markShownRead() async {
        let shown = Set(unread.map(\.id))
        guard !shown.isEmpty else { return }
        await security.markSecurityChangesRead(shown, of: peerUserId, as: account)
        await refresh()
    }

    private func publish(_ changes: [E2EEPeerIdentityChange]) {
        guard changes != unread else { return }
        unread = changes
    }
}
