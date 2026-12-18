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
    /// Un changement de `peerUserId` n'est PAS encore lu — ou le coffre n'a pas
    /// pu le dire : dans le doute, il ne l'est pas. C'est ce que demande la
    /// garde d'un geste destructeur (`EndToEndSignalApplier`).
    func hasUnsettledSecurityChange(of peerUserId: String, as account: String) async -> Bool
    /// Bat quand une lecture pourrait rendre autre chose qu'avant.
    var securityRevisions: AnyPublisher<Void, Never> { get }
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
        } catch {
            Logger.e2ee.warning("e2ee peer security not acknowledged count=\(ids.count, privacy: .public): \(String(describing: type(of: error)), privacy: .public)")
        }
        noteSecurityRevision()
    }

    func hasUnsettledSecurityChange(of peerUserId: String, as account: String) async -> Bool {
        guard let alerts = await peerSecurity(as: account), let unread = try? alerts.unread(of: peerUserId) else { return true }
        return !unread.isEmpty
    }

    /// Les traces du compte de la session ouverte, et de lui seul.
    private func peerSecurity(as account: String) async -> (any E2EEPeerSecurityAlertProviding)? {
        guard let owner = openAccount, owner == account else { return nil }
        return try? await ready(for: owner).peerSecurity
    }
}
