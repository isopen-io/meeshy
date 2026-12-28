import Foundation

// MARK: - Protocol

/// Le mode de déplacement côté REST (#18742) : le rapport de mon téléphone, la coupure globale, les modes de mes Sangs,
/// et ce que je partage à une personne. Le service ne décide de rien — QUAND rapporter est l'affaire de l'app, qui seule
/// lit l'activité ; la passerelle juge l'âge, l'appareil suivi et les cercles.
public protocol MotionServiceProviding: Sendable {
    /// `POST /me/device/motion { mode, since }` — rien d'autre.
    func report(_ report: MotionReport) async -> MotionReportOutcome
    /// `GET /relations/motion` — les états servis à moi, déjà filtrés.
    func snapshot() async throws -> [MotionState]
    /// `GET /me/device/motion/settings`.
    func emitterSettings() async throws -> MotionEmitterSettings
    /// `PUT /me/device/motion/settings` — couper, c'est couper pour tous (collecte comprise).
    func updateEmitterSettings(sharingEnabled: Bool) async throws -> MotionEmitterSettings
    /// `GET /relations/:userId/motion/settings`.
    func personSettings(userId: String) async throws -> MotionPersonSettings
    /// `PUT /relations/:userId/motion/settings { shared }`.
    func updatePersonSettings(userId: String, isShared: Bool) async throws -> MotionPersonSettings
}

public final class MotionService: MotionServiceProviding, Sendable {
    public static let shared = MotionService(deviceSettings: DeviceSettingsReader.shared, personReader: PersonSettingsReader.shared)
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

    public func report(_ report: MotionReport) async -> MotionReportOutcome {
        do {
            let response: APIResponse<MotionReportAck> = try await api.post(MeEndpoint.deviceMotion, body: report)
            return response.data.recorded ? .recorded : .ignored
        } catch MeeshyError.server(let status, _) where status == 400 {
            return .rejected
        } catch {
            return .failed
        }
    }

    public func snapshot() async throws -> [MotionState] {
        let response: APIResponse<MotionSnapshot> = try await api.request(
            RelationsEndpoint.motion, method: "GET", body: nil, queryItems: nil
        )
        return response.data.items
    }

    public func emitterSettings() async throws -> MotionEmitterSettings {
        try await deviceSettings.read(.motion) { $0.motion }
    }

    public func updateEmitterSettings(sharingEnabled: Bool) async throws -> MotionEmitterSettings {
        let response: APIResponse<MotionEmitterSettings> = try await api.put(
            MeEndpoint.deviceMotionSettings, body: MotionEmitterSettings(sharingEnabled: sharingEnabled)
        )
        return response.data
    }

    public func personSettings(userId: String) async throws -> MotionPersonSettings {
        try await personReader.read(.motion, of: userId) { $0.motion }
    }

    public func updatePersonSettings(userId: String, isShared: Bool) async throws -> MotionPersonSettings {
        let response: APIResponse<MotionPersonSettings> = try await api.put(
            RelationsEndpoint.byUserIdMotionSettings(userId: userId), body: MotionPersonSettingsUpdate(isShared: isShared)
        )
        return response.data
    }

    private struct MotionReportAck: Decodable { let recorded: Bool }
}
