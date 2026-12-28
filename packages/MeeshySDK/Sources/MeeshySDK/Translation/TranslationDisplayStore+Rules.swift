import Foundation

/// Les paires que le serveur traduit par défaut (`GET /translation-display`, #26314) : relues à la connexion, puis au
/// retour dans l'app quand leur fenêtre est passée (`UserPreferencesManager.unannouncedFreshness`), pour qu'une paire
/// s'ouvre ou se ferme sans nouvelle version de l'app.
extension TranslationDisplayStore {

    private struct Served: Decodable, Sendable {
        let defaultRules: [ServedRule]
    }

    /// `true` quand le serveur a répondu. Un échec garde les dernières paires connues ; une passerelle plus ancienne, qui
    /// n'a pas la route, les garde aussi, mais c'est une réponse : elle ne se redemande pas à chaque reconnexion (#26646).
    @discardableResult
    public func refreshRules(api: any APIClientProviding = APIClient.shared) async -> Bool {
        do {
            let response: APIResponse<Served> = try await api.request(TranslationDisplayEndpoint.root)
            // Le compte suivant peut être sur un autre serveur : la réponse d'une session finie ne s'y applique pas.
            try Task.checkCancellation()
            adoptRules(response.data.defaultRules)
            return true
        } catch {
            return GatewayRouteAbsence.isRouteAbsent(error)
        }
    }
}
