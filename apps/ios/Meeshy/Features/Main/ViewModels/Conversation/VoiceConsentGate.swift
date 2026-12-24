import Foundation
import MeeshySDK

protocol VoiceConsentGateProviding {
    var isKnownGranted: Bool { get }
    func fetchMissing() async -> Bool
    func grant() async throws
}

/// Le consentement au traitement des données de voix, lu et octroyé : ce que la
/// passerelle exige pour transcrire et traduire un vocal, et rien de plus
/// (#26306). Le profil vocal et le clonage ont leurs conditions d'âge : ils se
/// demandent dans les Réglages.
///
/// Les consentements que la passerelle a CONFIRMÉS d'abord (`PUT /me/consents`
/// à l'octroi, `GET /me/consents` à chaque relecture des préférences — #6624),
/// la même route relue en repli, pour un compte dont la relecture n'a pas
/// encore eu lieu sur cet appareil.
struct VoiceConsentGate: VoiceConsentGateProviding {
    var knownGranted: () -> Bool = { UserPreferencesManager.shared.voiceDataConsentGranted }
    var fetchHasConsent: @MainActor () async throws -> Bool = {
        VoiceConsentGate.holdsVoiceData(try await ConsentService.shared.consents())
    }
    var route: @MainActor () async throws -> Void = { try await UserPreferencesManager.shared.grantVoiceDataConsent() }

    var isKnownGranted: Bool { knownGranted() }

    func fetchMissing() async -> Bool {
        await Self.missing(fetchHasConsent)
    }

    func grant() async throws {
        try await route()
    }

    nonisolated static func holdsVoiceData(_ consents: [ConsentEntry]) -> Bool {
        consents.contains { $0.consentPurpose == .voiceData && $0.granted }
    }

    /// Pure, testable: maps a `hasConsent` fetch to "missing", fail-safe to false.
    nonisolated static func missing(_ fetchHasConsent: () async throws -> Bool) async -> Bool {
        do { return try await !fetchHasConsent() } catch { return false }
    }
}
