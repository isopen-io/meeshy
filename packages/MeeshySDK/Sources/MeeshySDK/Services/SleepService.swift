import Foundation

// MARK: - Protocol

/// Le sommeil déduit côté REST (#18740) : le rapport de mon appareil, mon accord explicite, les états de mes Proches et
/// Sangs, et ce que je partage à une personne. Le service ne décide de rien — QUAND rapporter est l'affaire de l'app,
/// qui seule voit la charge et l'activité ; la passerelle juge l'accord, l'âge et les cercles.
public protocol SleepServiceProviding: Sendable {
    /// `POST /me/device/sleep { state, since, source }` — rien d'autre.
    func report(_ report: SleepReport) async -> SleepReportOutcome
    /// `GET /relations/sleep` — les états servis à moi, déjà filtrés.
    func snapshot() async throws -> [SleepState]
    /// `GET /me/device/sleep/settings`.
    func consentSettings() async throws -> SleepConsentSettings
    /// `PUT /me/device/sleep/settings` — l'accord sur la version lue, ou son retrait.
    func updateConsent(_ update: SleepConsentUpdate) async -> SleepConsentOutcome
    /// `GET /relations/:userId/sleep/settings`.
    func personSettings(userId: String) async throws -> SleepPersonSettings
    /// `PUT /relations/:userId/sleep/settings { shared }`.
    func updatePersonSettings(userId: String, isShared: Bool) async throws -> SleepPersonSettings
}

public final class SleepService: SleepServiceProviding, Sendable {
    public static let shared = SleepService(deviceSettings: DeviceSettingsReader.shared, personReader: PersonSettingsReader.shared)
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

    public func report(_ report: SleepReport) async -> SleepReportOutcome {
        do {
            let response: APIResponse<SleepReportAck> = try await api.post(MeEndpoint.deviceSleep, body: report)
            return response.data.recorded ? .recorded : .ignored
        } catch MeeshyError.forbidden {
            return .consentRequired
        } catch MeeshyError.server(let status, _) where status == 400 {
            return .rejected
        } catch {
            return .failed
        }
    }

    public func snapshot() async throws -> [SleepState] {
        let response: APIResponse<SleepSnapshot> = try await api.request(
            RelationsEndpoint.sleep, method: "GET", body: nil, queryItems: nil
        )
        return response.data.items
    }

    public func consentSettings() async throws -> SleepConsentSettings {
        try await deviceSettings.read(.sleep) { $0.sleep }
    }

    public func updateConsent(_ update: SleepConsentUpdate) async -> SleepConsentOutcome {
        do {
            let response: APIResponse<SleepConsentSettings> = try await api.put(MeEndpoint.deviceSleepSettings, body: update)
            return .saved(response.data)
        } catch MeeshyError.forbidden {
            return .minor
        } catch MeeshyError.server(let status, _) where status == 400 {
            return .staleVersion
        } catch {
            return .failed
        }
    }

    public func personSettings(userId: String) async throws -> SleepPersonSettings {
        try await personReader.read(.sleep, of: userId) { $0.sleep }
    }

    public func updatePersonSettings(userId: String, isShared: Bool) async throws -> SleepPersonSettings {
        let response: APIResponse<SleepPersonSettings> = try await api.put(
            RelationsEndpoint.byUserIdSleepSettings(userId: userId), body: SleepPersonSettingsUpdate(isShared: isShared)
        )
        return response.data
    }

    private struct SleepReportAck: Decodable { let recorded: Bool }
}
