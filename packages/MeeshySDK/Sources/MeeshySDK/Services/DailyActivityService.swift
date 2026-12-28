import Foundation

// MARK: - Protocol

/// Mes pas du jour côté REST (#18750) : le rapport du podomètre, mon accord explicite, les états de mes Sangs et
/// l'exclusion d'une personne. Le service ne décide de rien — la passerelle juge l'accord, l'âge, le jour et les
/// cercles ; il traduit ses refus en issues typées, lues par leur STATUT, jamais par leur phrase.
public protocol DailyActivityServiceProviding: Sendable {
    /// `POST /me/device/activity { day, steps, distanceMeters?, timezone }`.
    func report(_ report: DailyActivityReport) async -> DailyActivityReportOutcome
    /// `GET /me/device/activity/settings`.
    func consentSettings() async throws -> DailyActivityConsentSettings
    /// `PUT /me/device/activity/settings` — l'accord sur la version lue, ou son retrait.
    func updateConsent(_ update: DailyActivityConsentUpdate) async -> DailyActivityConsentOutcome
    /// `GET /relations/activity` — les états servis à moi, déjà filtrés.
    func snapshot() async throws -> [DailyActivityState]
    /// `GET /relations/:userId/activity/settings`.
    func personSettings(userId: String) async throws -> DailyActivityPersonSettings
    /// `PUT /relations/:userId/activity/settings { shared }`.
    func updatePersonSettings(userId: String, isShared: Bool) async throws -> DailyActivityPersonSettings
}

public final class DailyActivityService: DailyActivityServiceProviding, Sendable {
    public static let shared = DailyActivityService(deviceSettings: DeviceSettingsReader.shared, personReader: PersonSettingsReader.shared)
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

    public func report(_ report: DailyActivityReport) async -> DailyActivityReportOutcome {
        do {
            let response: APIResponse<DailyActivityReportAck> = try await api.post(MeEndpoint.deviceActivity, body: report)
            return .accepted(response.data)
        } catch MeeshyError.forbidden {
            return .consentRequired
        } catch MeeshyError.server(let status, _) where status == 400 {
            return .rejected
        } catch {
            return .failed
        }
    }

    public func consentSettings() async throws -> DailyActivityConsentSettings {
        try await deviceSettings.read(.activity) { $0.activity }
    }

    public func updateConsent(_ update: DailyActivityConsentUpdate) async -> DailyActivityConsentOutcome {
        do {
            let response: APIResponse<DailyActivityConsentSettings> = try await api.put(MeEndpoint.deviceActivitySettings, body: update)
            return .saved(response.data)
        } catch MeeshyError.forbidden {
            return .minor
        } catch MeeshyError.server(let status, _) where status == 400 {
            return .staleVersion
        } catch MeeshyError.server(let status, _) where status == 503 {
            return .busy
        } catch {
            return .failed
        }
    }

    public func snapshot() async throws -> [DailyActivityState] {
        let response: APIResponse<DailyActivitySnapshot> = try await api.request(
            RelationsEndpoint.activity, method: "GET", body: nil, queryItems: nil
        )
        return response.data.items
    }

    public func personSettings(userId: String) async throws -> DailyActivityPersonSettings {
        try await personReader.read(.activity, of: userId) { $0.activity }
    }

    public func updatePersonSettings(userId: String, isShared: Bool) async throws -> DailyActivityPersonSettings {
        let response: APIResponse<DailyActivityPersonSettings> = try await api.put(
            RelationsEndpoint.byUserIdActivitySettings(userId: userId), body: DailyActivityPersonSettingsUpdate(isShared: isShared)
        )
        return response.data
    }
}
