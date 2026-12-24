import Foundation
import MeeshySDK

protocol VoiceConsentGateProviding {
    var isKnownGranted: Bool { get }
    func fetchMissing() async -> Bool
    func grant() async throws
}

/// L'accord de traitement de la voix (`voice-data`), le seul que transcrire et
/// traduire exigent (#26306) — jamais le profil vocal ni le clonage. Ce que la
/// passerelle a CONFIRMÉ d'abord (#6624), sinon `GET /me/consents`, pour un
/// compte dont la relecture n'a pas encore eu lieu sur cet appareil.
struct VoiceConsentGate: VoiceConsentGateProviding {
    var knownGranted: () -> Bool = { UserPreferencesManager.shared.voiceDataConsentGranted }
    var fetchHasConsent: @MainActor () async throws -> Bool = { try await UserPreferencesManager.shared.refreshVoiceDataConsent() }
    var route: @MainActor () async throws -> Void = { try await UserPreferencesManager.shared.grantVoiceAutoTranslationConsent() }

    var isKnownGranted: Bool { knownGranted() }

    func fetchMissing() async -> Bool {
        await Self.missing(fetchHasConsent)
    }

    func grant() async throws {
        try await route()
    }

    /// Pure, testable: maps a `hasConsent` fetch to "missing", fail-safe to false.
    nonisolated static func missing(_ fetchHasConsent: () async throws -> Bool) async -> Bool {
        do { return try await !fetchHasConsent() } catch { return false }
    }
}
