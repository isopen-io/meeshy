import Foundation

/// Les paires que le serveur traduit par défaut (`GET /translation-display`, #26314) : relues à la connexion et au
/// retour au premier plan, pour qu'une paire s'ouvre ou se ferme sans nouvelle version de l'app.
extension TranslationDisplayStore {

    private struct Served: Decodable, Sendable {
        let defaultRules: [ServedRule]
    }

    /// Un échec garde les dernières paires connues.
    public func refreshRules(api: any APIClientProviding = APIClient.shared) async {
        guard let response: APIResponse<Served> = try? await api.request(TranslationDisplayEndpoint.root) else { return }
        adoptRules(response.data.defaultRules)
    }
}
