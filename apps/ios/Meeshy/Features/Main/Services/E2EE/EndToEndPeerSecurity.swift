import Combine
import Foundation
import MeeshyE2EE
import MeeshySDK
import os

/// Ce qui a changé chez un contact sur CET appareil (#13196, #24342), vu par
/// l'app : la clé de sécurité d'un de ses appareils a été remplacée, ou un
/// appareil s'est ajouté à ceux qu'on lui connaissait. Le coffre l'a écrit dans
/// la transaction où libsignal rangeait la clé ; l'app le lit, le dit dans le
/// fil et le marque lu.
///
/// Modèle de menace : serveur compromis actif. Il produit ces traces en se
/// faisant passer pour le contact et ne peut pas les effacer.
nonisolated protocol EndToEndPeerSecurityProviding: Sendable {
    /// Les changements non lus de `peerUserId` dans le coffre de `account` ;
    /// rien si ce n'est pas le compte de la session ouverte.
    func unreadSecurityChanges(of peerUserId: String, as account: String) async -> [E2EEPeerIdentityChange]
    /// Marque lus ces changements-là, et eux seuls : un changement survenu
    /// depuis l'affichage reste à lire.
    func markSecurityChangesRead(_ ids: Set<String>, of peerUserId: String, as account: String) async
    /// Ce que le coffre sait de `peerUserId`, pour la garde d'un geste
    /// destructeur (`EndToEndSignalApplier`). Un coffre qui ne répond pas rend
    /// `.unknown` : dans le doute, rien n'est tenu pour acquis.
    func securityStanding(of peerUserId: String, as account: String) async -> EndToEndPeerStanding
    /// Bat quand une lecture pourrait rendre autre chose qu'avant.
    var securityRevisions: AnyPublisher<Void, Never> { get }
}

/// Ce que cet appareil sait d'un contact au moment de juger un geste destructeur.
nonisolated struct EndToEndPeerStanding: Equatable, Sendable {
    /// Ses appareils sont connus : un appareil de plus chez lui laisserait une trace.
    let devicesKnown: Bool
    /// Une clé remplacée ou un appareil ajouté n'est pas encore lu.
    let hasUnreadChange: Bool
    /// Ses appareils dont le numéro de sécurité a été comparé, pour leur clé
    /// actuelle (#24493).
    let verifiedDevices: Set<UInt32>

    init(devicesKnown: Bool, hasUnreadChange: Bool, verifiedDevices: Set<UInt32> = []) {
        self.devicesKnown = devicesKnown
        self.hasUnreadChange = hasUnreadChange
        self.verifiedDevices = verifiedDevices
    }

    static let unknown = EndToEndPeerStanding(devicesKnown: false, hasUnreadChange: true)
    static let settled = EndToEndPeerStanding(devicesKnown: true, hasUnreadChange: false)

    /// Rien ne retient un geste de ce contact : appareils connus, rien à lire.
    var isSettled: Bool { devicesKnown && !hasUnreadChange }
}

extension EndToEndMessagingRuntime: EndToEndPeerSecurityProviding {
    func unreadSecurityChanges(of peerUserId: String, as account: String) async -> [E2EEPeerIdentityChange] {
        guard !peerUserId.isEmpty, let alerts = await peerSecurity(as: account) else { return [] }
        do {
            return try alerts.unread(of: peerUserId)
        } catch {
            Logger.e2ee.warning("e2ee peer security unreadable: \(String(describing: type(of: error)), privacy: .public)")
            return []
        }
    }

    func markSecurityChangesRead(_ ids: Set<String>, of peerUserId: String, as account: String) async {
        guard !ids.isEmpty, let alerts = await peerSecurity(as: account) else { return }
        do {
            try alerts.acknowledge(ids, of: peerUserId)
            noteSecurityAcknowledgement()
        } catch {
            Logger.e2ee.warning("e2ee peer security not acknowledged count=\(ids.count, privacy: .public): \(String(describing: type(of: error)), privacy: .public)")
        }
        noteSecurityRevision()
    }

    func securityStanding(of peerUserId: String, as account: String) async -> EndToEndPeerStanding {
        guard let alerts = await peerSecurity(as: account),
              let unread = try? alerts.unread(of: peerUserId),
              let known = try? alerts.devicesAreKnown(of: peerUserId)
        else { return .unknown }
        return EndToEndPeerStanding(
            devicesKnown: known, hasUnreadChange: !unread.isEmpty,
            verifiedDevices: await verifiedDevices(of: peerUserId, as: account)
        )
    }

    /// Des numéros illisibles ne vérifient personne.
    private func verifiedDevices(of peerUserId: String, as account: String) async -> Set<UInt32> {
        let numbers = await safetyNumbers(of: peerUserId, as: account) ?? []
        return Set(numbers.filter { $0.verifiedAt != nil }.map(\.deviceId))
    }

    /// Les traces du compte de la session ouverte, et de lui seul.
    private func peerSecurity(as account: String) async -> (any E2EEPeerSecurityAlertProviding)? {
        guard let owner = openAccount, owner == account else { return nil }
        return try? await ready(for: owner).peerSecurity
    }
}
