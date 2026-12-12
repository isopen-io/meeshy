import Foundation

/// Ce qui traduit les identités HÉRITÉES d'un favori ou d'un récent en références (#23142, #23147).
public protocol StickerLegacyIdentityTranslating: Sendable {
    /// Une référence par clé, dans leur ordre ; `nil` pour une identité que la passerelle ne sait pas traduire. Au
    /// plus `StickerLegacyIdentities.batchMax` clés par appel.
    func translate(_ keys: [String], account: StickerLibraryAccount) async throws -> [StickerReference?]
}

/// **La route de la migration UNIQUE des favoris et des récents** — `POST /api/v1/stickers/legacy-identities`
/// (GL). Les clés sont celles que le client range déjà (`StickerUsageEntry.id`) ; la table des anciennes identités
/// ne quitte jamais la passerelle. La requête part sous le jeton du compte CAPTURÉ, vers le serveur qui l'a émis.
public struct StickerLegacyIdentities: StickerLegacyIdentityTranslating {
    public static let shared = StickerLegacyIdentities()
    /// `LEGACY_IDENTITY_BATCH_MAX` de la passerelle : au-delà, la requête est refusée.
    public static let batchMax = 200

    private let pinned: PinnedRequesting

    public init(pinned: PinnedRequesting = APIClient.shared) {
        self.pinned = pinned
    }

    private struct Body: Encodable { let identities: [String] }
    private struct Refs: Decodable { let refs: [StickerJSONValue] }

    public func translate(_ keys: [String], account: StickerLibraryAccount) async throws -> [StickerReference?] {
        guard keys.count <= Self.batchMax else { throw StickerLibraryAPIError.status(400) }
        guard !keys.isEmpty else { return [] }
        let body = try JSONEncoder().encode(Body(identities: keys))
        let response: APIResponse<Refs> = try await pinned.requestPinned(
            StickersEndpoint.legacyIdentities, method: "POST", body: body, headers: [:],
            bearerToken: account.bearerToken, serverOrigin: account.serverOrigin)
        guard response.data.refs.count == keys.count else { throw StickerLibraryAPIError.malformedResponse }
        return response.data.refs.map(StickerReference.read)
    }
}
