import Foundation

// MARK: - Protocol

/// L'heure locale côté REST (#18739) : le rapport du fuseau de mon appareil, les fuseaux de mes Amis, et la coupure
/// globale. Le service ne décide de rien — QUAND rapporter est l'affaire de l'app, qui seule voit le fuseau système.
public protocol LocalTimeServiceProviding: Sendable {
    /// `PUT /me/device/time-zone { timeZone }` — un identifiant IANA, et rien d'autre.
    func report(timeZone: String) async -> LocalTimeReportOutcome
    /// `GET /relations/local-times` — les fuseaux servis à moi, déjà filtrés.
    func snapshot() async throws -> [LocalTimeState]
    /// `GET /me/device/time-zone/settings`.
    func emitterSettings() async throws -> LocalTimeEmitterSettings
    /// `PUT /me/device/time-zone/settings` — couper, c'est couper pour tous.
    func updateEmitterSettings(sharingEnabled: Bool) async throws -> LocalTimeEmitterSettings
}

public final class LocalTimeService: LocalTimeServiceProviding, Sendable {
    public static let shared = LocalTimeService(deviceSettings: DeviceSettingsReader.shared)
    private let api: APIClientProviding
    let deviceSettings: DeviceSettingsReader

    init(api: APIClientProviding = APIClient.shared, deviceSettings: DeviceSettingsReader? = nil) {
        self.api = api
        self.deviceSettings = deviceSettings ?? DeviceSettingsReader(api: api)
    }

    public func report(timeZone: String) async -> LocalTimeReportOutcome {
        do {
            let response: APIResponse<LocalTimeAck> = try await api.put(
                MeEndpoint.deviceTimeZone, body: LocalTimeReport(timeZone: timeZone)
            )
            return .stored(timeZone: response.data.timeZone)
        } catch {
            return .failed
        }
    }

    public func snapshot() async throws -> [LocalTimeState] {
        let response: APIResponse<LocalTimeSnapshot> = try await api.request(
            RelationsEndpoint.localTimes, method: "GET", body: nil, queryItems: nil
        )
        return response.data.items
    }

    public func emitterSettings() async throws -> LocalTimeEmitterSettings {
        try await deviceSettings.read(.timeZone) { $0.timeZone }
    }

    public func updateEmitterSettings(sharingEnabled: Bool) async throws -> LocalTimeEmitterSettings {
        let response: APIResponse<LocalTimeEmitterSettings> = try await api.put(
            MeEndpoint.deviceTimeZoneSettings, body: LocalTimeEmitterSettings(sharingEnabled: sharingEnabled)
        )
        return response.data
    }

    private struct LocalTimeAck: Decodable { let timeZone: String }
}
