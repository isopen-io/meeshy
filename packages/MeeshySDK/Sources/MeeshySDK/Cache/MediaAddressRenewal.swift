import Foundation

/// **Une adresse signée est échue, le fichier existe encore (#26836).**
///
/// Un téléchargement coupé se reprend une heure ou un mois plus tard ; l'adresse
/// qu'il avait, elle, ne vaut que quelques heures. Son refus (`404`) ne dit donc
/// rien du fichier : la fiche de la pièce dit s'il existe encore, et où il se lit.
struct MediaAddressRenewal {
    /// La session qui lit la fiche.
    let session: URLSession

    /// `send`, refait UNE fois à l'adresse du moment quand celle de `request` est
    /// échue. Le refus revient tel quel si l'adresse n'est pas signée, si elle est
    /// déjà la bonne, ou si la pièce n'existe plus : le fichier est alors perdu
    /// pour de bon. Une fiche injoignable lève : ce qui est déjà reçu attend.
    func answer<Received>(
        to request: URLRequest,
        isolation: isolated (any Actor)? = #isolation,
        _ send: (URLRequest) async throws -> (Received, URLResponse)
    ) async throws -> (Received, URLResponse) {
        let first = try await send(request)
        guard let http = first.1 as? HTTPURLResponse, MediaCacheDirective.meansGone(statusCode: http.statusCode),
              let current = try await currentAddress(of: request.url) else { return first }
        var renewed = request
        renewed.url = current
        return try await send(renewed)
    }

    private func currentAddress(of refused: URL?) async throws -> URL? {
        guard let refused, let signed = SignedMediaAddress(refused.absoluteString),
              var sheet = URLComponents(url: refused, resolvingAgainstBaseURL: false) else { return nil }
        sheet.path = AttachmentsEndpoint.byAttachmentIdMetadata(attachmentId: signed.pieceId).path
        sheet.query = nil
        sheet.fragment = nil
        guard let sheetURL = sheet.url else { return nil }
        let (body, response) = try await session.data(for: DiskCacheStore.networkRequest(
            for: sheetURL,
            apiOrigin: MeeshyConfig.shared.serverOrigin,
            authToken: APIClient.shared.authToken,
            sessionToken: APIClient.shared.anonymousSessionToken
        ))
        try Task.checkCancellation()
        guard let http = response as? HTTPURLResponse else { throw DiskCacheStore.DiskCacheError.notCached(refused.absoluteString) }
        if MediaCacheDirective.meansGone(statusCode: http.statusCode) { return nil }
        guard (200...299).contains(http.statusCode) else { throw DiskCacheStore.DiskCacheError.notCached(refused.absoluteString) }
        guard let served = signed.served(in: String(decoding: body, as: UTF8.self)), served != refused.absoluteString else { return nil }
        return URL(string: served)
    }
}
