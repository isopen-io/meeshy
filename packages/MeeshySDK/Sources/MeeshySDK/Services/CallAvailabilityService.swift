import Foundation

// MARK: - Protocol

/// « Dispo pour un appel » côté REST (#18743) : la pose d'une durée fermée, l'extinction, mon statut relu, les statuts de
/// mes Amis et l'exclusion d'une personne. Le service ne décide de rien — la passerelle juge les cercles et la fin ; il
/// traduit ses refus en issues typées, lues par leur STATUT, jamais par leur phrase.
public protocol CallAvailabilityServiceProviding: Sendable {
    /// `PUT /me/call-availability { until, timezone }`.
    func set(_ duration: CallAvailabilityDuration, timezone: String) async -> CallAvailabilitySetOutcome
    /// `DELETE /me/call-availability`.
    func clear() async -> CallAvailabilityClearOutcome
    /// `GET /me/call-availability` — ma fenêtre, `nil` quand je ne suis pas dispo.
    func mine() async throws -> CallAvailabilityWindow?
    /// `GET /relations/call-availability` — les statuts servis à moi, déjà filtrés.
    func snapshot() async throws -> [CallAvailabilityState]
    /// `GET /relations/:userId/call-availability/settings`.
    func personSettings(userId: String) async throws -> CallAvailabilityPersonSettings
    /// `PUT /relations/:userId/call-availability/settings { shared }`.
    func updatePersonSettings(userId: String, isShared: Bool) async throws -> CallAvailabilityPersonSettings
}

public final class CallAvailabilityService: CallAvailabilityServiceProviding, Sendable {
    public static let shared = CallAvailabilityService(deviceSettings: DeviceSettingsReader.shared, personReader: PersonSettingsReader.shared)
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

    public func set(_ duration: CallAvailabilityDuration, timezone: String) async -> CallAvailabilitySetOutcome {
        do {
            let response: APIResponse<CallAvailabilitySetAck> = try await api.put(
                MeEndpoint.callAvailability, body: CallAvailabilitySet(duration: duration, timezone: timezone)
            )
            return .set(response.data)
        } catch MeeshyError.server(let status, _) where status == 400 {
            return .rejected
        } catch MeeshyError.server(let status, _) where status == 503 {
            return .busy
        } catch {
            return .failed
        }
    }

    public func clear() async -> CallAvailabilityClearOutcome {
        do {
            let response: APIResponse<CallAvailabilityClearAck> = try await api.request(
                MeEndpoint.callAvailability, method: "DELETE", body: nil, queryItems: nil
            )
            return .cleared(response.data.cleared)
        } catch MeeshyError.server(let status, _) where status == 503 {
            return .busy
        } catch {
            return .failed
        }
    }

    public func mine() async throws -> CallAvailabilityWindow? {
        let mine: CallAvailabilityMine = try await deviceSettings.read(.callAvailability) { $0.callAvailability }
        return mine.window
    }

    public func snapshot() async throws -> [CallAvailabilityState] {
        let response: APIResponse<CallAvailabilitySnapshot> = try await api.request(
            RelationsEndpoint.callAvailability, method: "GET", body: nil, queryItems: nil
        )
        return response.data.items
    }

    public func personSettings(userId: String) async throws -> CallAvailabilityPersonSettings {
        try await personReader.read(.callAvailability, of: userId) { $0.callAvailability }
    }

    public func updatePersonSettings(userId: String, isShared: Bool) async throws -> CallAvailabilityPersonSettings {
        let response: APIResponse<CallAvailabilityPersonSettings> = try await api.put(
            RelationsEndpoint.byUserIdCallAvailabilitySettings(userId: userId),
            body: CallAvailabilityPersonSettingsUpdate(isShared: isShared)
        )
        return response.data
    }

    private struct CallAvailabilityClearAck: Decodable { let cleared: Bool }
}
