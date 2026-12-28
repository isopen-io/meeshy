import Foundation

// MARK: - Protocol

/// « En appel » côté REST (#18753) : le rapport de mon téléphone, les appels de mes Sangs, et les deux réglages. Le
/// service ne décide de rien — QUAND rapporter est l'affaire de l'app, qui seule voit les appels (`CXCallObserver`).
public protocol PhoneCallServiceProviding: Sendable {
    /// `POST /me/device/call { active }` — un booléen, et rien d'autre.
    func report(active: Bool) async -> PhoneCallReportOutcome
    /// `GET /relations/phone-calls` — les appels en cours, déjà filtrés pour moi.
    func snapshot() async throws -> [PhoneCallState]
    /// `GET /me/device/call/settings`.
    func emitterSettings() async throws -> PhoneCallEmitterSettings
    /// `PUT /me/device/call/settings` — couper, c'est couper pour tous (collecte comprise).
    func updateEmitterSettings(sharingEnabled: Bool) async throws -> PhoneCallEmitterSettings
    func personSettings(userId: String) async throws -> PhoneCallPersonSettings
    func updatePersonSettings(userId: String, isShared: Bool) async throws -> PhoneCallPersonSettings
}

public final class PhoneCallService: PhoneCallServiceProviding, Sendable {
    public static let shared = PhoneCallService(deviceSettings: DeviceSettingsReader.shared, personReader: PersonSettingsReader.shared)
    private let api: APIClientProviding
    let deviceSettings: DeviceSettingsReader
    let personReader: PersonSettingsReader

    init(
        api: APIClientProviding = APIClient.shared, deviceSettings: DeviceSettingsReader? = nil, personReader: PersonSettingsReader? = nil
    ) {
        self.api = api
        self.deviceSettings = deviceSettings ?? DeviceSettingsReader(api: api)
        self.personReader = personReader ?? PersonSettingsReader(api: api)
    }

    public func report(active: Bool) async -> PhoneCallReportOutcome {
        do {
            let response: APIResponse<PhoneCallAck> = try await api.post(MeEndpoint.deviceCall, body: PhoneCallReport(active: active))
            return response.data.tracked ? .tracked : .ignored
        } catch {
            return .failed
        }
    }

    public func snapshot() async throws -> [PhoneCallState] {
        let response: APIResponse<PhoneCallSnapshot> = try await api.request(
            RelationsEndpoint.phoneCalls, method: "GET", body: nil, queryItems: nil
        )
        return response.data.items
    }

    public func emitterSettings() async throws -> PhoneCallEmitterSettings {
        try await deviceSettings.read(.call) { $0.call }
    }

    public func updateEmitterSettings(sharingEnabled: Bool) async throws -> PhoneCallEmitterSettings {
        let response: APIResponse<PhoneCallEmitterSettings> = try await api.put(
            MeEndpoint.deviceCallSettings, body: PhoneCallEmitterSettings(sharingEnabled: sharingEnabled)
        )
        return response.data
    }

    public func personSettings(userId: String) async throws -> PhoneCallPersonSettings {
        try await personReader.read(.phoneCall, of: userId) { $0.phoneCall }
    }

    public func updatePersonSettings(userId: String, isShared: Bool) async throws -> PhoneCallPersonSettings {
        let response: APIResponse<PhoneCallPersonSettings> = try await api.put(
            RelationsEndpoint.byUserIdPhoneCallSettings(userId: userId),
            body: PhoneCallPersonSettingsUpdate(isShared: isShared)
        )
        return response.data
    }

    private struct PhoneCallAck: Decodable { let tracked: Bool }
}
