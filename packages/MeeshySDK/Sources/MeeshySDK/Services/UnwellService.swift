import Foundation

// MARK: - Protocol

/// « Je ne me sens pas bien » côté REST (#18749) : la déclaration, « Ça va mieux », mon accord explicite, les états de
/// mes Sangs et l'exclusion d'une personne. Le service ne décide de rien — la passerelle juge l'accord, l'âge et les
/// cercles ; il traduit ses refus en issues typées, lues par leur STATUT, jamais par leur phrase.
public protocol UnwellServiceProviding: Sendable {
    /// `POST /me/health/unwell { state: 'unwell' }` — un état fermé, rien d'autre.
    func declare() async -> UnwellDeclareOutcome
    /// `DELETE /me/health/unwell` — « Ça va mieux ».
    func clear() async -> UnwellClearOutcome
    /// `GET /me/health/unwell/settings`.
    func consentSettings() async throws -> UnwellConsentSettings
    /// `PUT /me/health/unwell/settings` — l'accord sur la version lue, ou son retrait.
    func updateConsent(_ update: UnwellConsentUpdate) async -> UnwellConsentOutcome
    /// `GET /relations/unwell` — les états servis à moi, déjà filtrés.
    func snapshot() async throws -> [UnwellState]
    /// `GET /relations/:userId/unwell/settings`.
    func personSettings(userId: String) async throws -> UnwellPersonSettings
    /// `PUT /relations/:userId/unwell/settings { shared }`.
    func updatePersonSettings(userId: String, isShared: Bool) async throws -> UnwellPersonSettings
}

public final class UnwellService: UnwellServiceProviding, Sendable {
    public static let shared = UnwellService(deviceSettings: DeviceSettingsReader.shared, personReader: PersonSettingsReader.shared)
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

    public func declare() async -> UnwellDeclareOutcome {
        do {
            let response: APIResponse<UnwellDeclareAck> = try await api.post(MeEndpoint.healthUnwell, body: UnwellDeclare())
            return .declared(response.data)
        } catch MeeshyError.forbidden {
            return .consentRequired
        } catch MeeshyError.server(let status, _) where status == 503 {
            return .busy
        } catch {
            return .failed
        }
    }

    public func clear() async -> UnwellClearOutcome {
        do {
            let response: APIResponse<UnwellClearAck> = try await api.request(
                MeEndpoint.healthUnwell, method: "DELETE", body: nil, queryItems: nil
            )
            return .cleared(response.data.cleared)
        } catch MeeshyError.server(let status, _) where status == 503 {
            return .busy
        } catch {
            return .failed
        }
    }

    public func consentSettings() async throws -> UnwellConsentSettings {
        try await deviceSettings.read(.unwell) { $0.unwell }
    }

    public func updateConsent(_ update: UnwellConsentUpdate) async -> UnwellConsentOutcome {
        do {
            let response: APIResponse<UnwellConsentSettings> = try await api.put(MeEndpoint.healthUnwellSettings, body: update)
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

    public func snapshot() async throws -> [UnwellState] {
        let response: APIResponse<UnwellSnapshot> = try await api.request(
            RelationsEndpoint.unwell, method: "GET", body: nil, queryItems: nil
        )
        return response.data.items
    }

    public func personSettings(userId: String) async throws -> UnwellPersonSettings {
        try await personReader.read(.unwell, of: userId) { $0.unwell }
    }

    public func updatePersonSettings(userId: String, isShared: Bool) async throws -> UnwellPersonSettings {
        let response: APIResponse<UnwellPersonSettings> = try await api.put(
            RelationsEndpoint.byUserIdUnwellSettings(userId: userId), body: UnwellPersonSettingsUpdate(isShared: isShared)
        )
        return response.data
    }

    private struct UnwellClearAck: Decodable { let cleared: Bool }
}
