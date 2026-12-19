import Foundation

// MARK: - Protocol

/// La distance de mes Sangs côté REST (#18752) : le rattrapage, et rien d'autre. Aucun rapport montant (le serveur la
/// calcule depuis les positions déjà partagées) et aucun réglage propre (elle suit la position du Sang).
public protocol BloodDistanceServiceProviding: Sendable {
    /// `GET /relations/distances` — les distances servies à moi, déjà arrondies et filtrées.
    func snapshot() async throws -> [BloodDistanceState]
}

public final class BloodDistanceService: BloodDistanceServiceProviding, Sendable {
    public static let shared = BloodDistanceService()
    private let api: APIClientProviding

    init(api: APIClientProviding = APIClient.shared) {
        self.api = api
    }

    public func snapshot() async throws -> [BloodDistanceState] {
        let response: APIResponse<BloodDistanceSnapshot> = try await api.request(
            RelationsEndpoint.distances, method: "GET", body: nil, queryItems: nil
        )
        return response.data.items
    }
}
