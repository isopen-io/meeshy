import Foundation

/// Le corps d'un retrait par la modération (#11151) : `{ "reason": … }`.
///
/// **Public depuis #24930** : le rejeu d'un retrait depuis la file durable
/// compose la requête lui-même (il doit joindre l'en-tête d'idempotence
/// `X-Client-Mutation-Id`, que `deleteRemovingContent` ne porte pas), et la
/// forme de ce corps ne se réécrit pas une seconde fois — une jumelle
/// divergente du contrat d'un retrait de modération ne se verrait depuis
/// aucun des deux sites.
public struct ContentRemovalBody: Encodable, Sendable {
    public let reason: String

    public init(reason: String) {
        self.reason = reason
    }
}

extension APIClientProviding {
    /// **Un DELETE qui porte, ou non, le motif d'un retrait** (#11151). Sans
    /// motif, la requête part SANS corps — l'auteur qui supprime son propre
    /// contenu envoie celle d'avant, à l'octet près (rétrocompatibilité).
    ///
    /// Avec motif, la réponse se lit comme celle du DELETE sans corps : un
    /// accusé (`DeletionAcknowledgement`, #10605). La passerelle sert
    /// `{ messageId, deleted, meta }` au retrait d'un message ; la lire en
    /// `[String: Bool]` faisait d'un retrait réussi une erreur, et l'app
    /// remettait à l'écran le message que le serveur venait de retirer (#11529).
    func deleteRemovingContent(_ endpoint: any MeeshyEndpoint, reason: String?) async throws {
        guard let reason else {
            let _: APIResponse<[String: Bool]> = try await delete(endpoint)
            return
        }
        let body = try JSONEncoder().encode(ContentRemovalBody(reason: reason))
        let _: DeletionAcknowledgement = try await request(endpoint, method: "DELETE", body: body, queryItems: nil)
    }
}
