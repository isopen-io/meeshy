import Combine
import Foundation
import MeeshyE2EE
import os

/// Les numéros de sécurité d'un contact (#12520), vus par l'app : un par
/// appareil du contact avec lequel CET appareil a une session, calculé sur la
/// clé de son coffre, et sa vérification par QR. Tout reste sur l'appareil.
///
/// Modèle de menace : serveur compromis actif qui présente sa propre clé sous
/// l'adresse d'un appareil du contact. Le numéro comparé hors du serveur le
/// révèle ; rien ici ne lui demande quoi comparer.
nonisolated protocol EndToEndSafetyNumberProviding: Sendable {
    /// Les numéros de `peerUserId` dans le coffre de `account` ; `nil` quand le
    /// coffre ne répond pas ou n'est pas celui de la session ouverte.
    func safetyNumbers(of peerUserId: String, as account: String) async -> [E2EESafetyNumber]?
    /// Compare le texte d'un QR lu aux numéros du contact ; un code identique
    /// marque l'appareil correspondant vérifié. `nil` quand le coffre ne répond pas.
    func verifySafetyNumber(scanned payload: String, of peerUserId: String, as account: String) async -> E2EESafetyNumberScan?
    /// Bat quand une lecture pourrait rendre autre chose qu'avant.
    var securityRevisions: AnyPublisher<Void, Never> { get }
}

extension EndToEndMessagingRuntime: EndToEndSafetyNumberProviding {
    func safetyNumbers(of peerUserId: String, as account: String) async -> [E2EESafetyNumber]? {
        guard !peerUserId.isEmpty, let numbers = await safetyNumberStore(as: account) else { return nil }
        do {
            return try numbers.numbers(of: peerUserId)
        } catch {
            Logger.e2ee.warning("e2ee safety numbers unreadable: \(String(describing: type(of: error)), privacy: .public)")
            return nil
        }
    }

    func verifySafetyNumber(scanned payload: String, of peerUserId: String, as account: String) async -> E2EESafetyNumberScan? {
        guard !peerUserId.isEmpty, let numbers = await safetyNumberStore(as: account) else { return nil }
        do {
            let scan = try numbers.verify(scanned: payload, of: peerUserId)
            Logger.e2ee.info("e2ee safety number scanned verdict=\(scan.verdict.rawValue, privacy: .public)")
            if scan.verdict == .match { noteSecurityRevision() }
            return scan
        } catch {
            Logger.e2ee.warning("e2ee safety number not compared: \(String(describing: type(of: error)), privacy: .public)")
            return nil
        }
    }

    /// Les numéros du compte de la session ouverte, et de lui seul.
    private func safetyNumberStore(as account: String) async -> (any E2EESafetyNumberProviding)? {
        guard let owner = openAccount, owner == account else { return nil }
        return try? await ready(for: owner).safetyNumbers
    }
}
