import Foundation

// MARK: - Protocol

public protocol MessageServiceProviding: Sendable {
    func list(conversationId: String, offset: Int, limit: Int, includeReplies: Bool, includeTranslations: Bool, languages: [String]?) async throws -> MessagesAPIResponse
    func listBefore(conversationId: String, before: String, limit: Int, includeReplies: Bool, includeTranslations: Bool, languages: [String]?) async throws -> MessagesAPIResponse
    func listAfter(conversationId: String, after: Date, limit: Int, includeReplies: Bool, includeTranslations: Bool, languages: [String]?) async throws -> MessagesAPIResponse
    func listAround(conversationId: String, around: String, limit: Int, includeReplies: Bool, includeTranslations: Bool, languages: [String]?) async throws -> MessagesAPIResponse
    /// #8095 — la vue `media` de la collection : les seuls messages portant au
    /// moins une image ou une vidéo non vue-unique, du plus récent au plus
    /// ancien. `before == nil` ⇒ la page la plus récente. #8103 — `kinds`
    /// choisit les genres de l'index (union), `query` y cherche (contenu, nom
    /// de fichier d'origine).
    func listMedia(conversationId: String, kinds: [ConversationMediaKind], query: String?, before: String?, limit: Int, languages: [String]?) async throws -> MessagesAPIResponse
    func send(conversationId: String, request: SendMessageRequest) async throws -> SendMessageResponseData
    func edit(messageId: String, content: String) async throws -> APIMessage
    /// #24359 (H2) — l'édition déclare aussi la langue du message. `nil` ⇒ la
    /// langue n'est pas réécrite. Requirement séparée avec défaut, comme
    /// `delete(reason:)` : un double qui ne la surcharge pas reste conforme.
    func edit(messageId: String, content: String, originalLanguage: String?) async throws -> APIMessage
    func delete(conversationId: String, messageId: String) async throws
    /// #11151 — le retrait du message d'un AUTRE porte son motif. Requirement
    /// séparée avec défaut : un double qui ne la surcharge pas reste conforme.
    func delete(conversationId: String, messageId: String, reason: String?) async throws
    func pin(conversationId: String, messageId: String) async throws
    func unpin(conversationId: String, messageId: String) async throws
    func consumeViewOnce(conversationId: String, messageId: String) async throws -> ConsumeViewOnceResponse
    func search(conversationId: String, query: String, limit: Int) async throws -> MessagesAPIResponse
    func searchWithCursor(conversationId: String, query: String, cursor: String) async throws -> MessagesAPIResponse
}

public extension MessageServiceProviding {
    func edit(messageId: String, content: String, originalLanguage: String?) async throws -> APIMessage {
        guard originalLanguage == nil else { throw APIError.serverError(501, "edit(originalLanguage:) not implemented by \(Self.self)") }
        return try await edit(messageId: messageId, content: content)
    }

    func delete(conversationId: String, messageId: String, reason: String?) async throws {
        guard reason == nil else { throw APIError.serverError(501, "delete(reason:) not implemented by \(Self.self)") }
        try await delete(conversationId: conversationId, messageId: messageId)
    }

    /// L'appel de #8100 — l'index VISUEL, sans recherche.
    func listMedia(conversationId: String, before: String?, limit: Int, languages: [String]?) async throws -> MessagesAPIResponse {
        try await listMedia(
            conversationId: conversationId, kinds: [.visual], query: nil,
            before: before, limit: limit, languages: languages
        )
    }
}

/// #8303 — la consommation des messages flamme-œil lus (contrat #8302).
/// Protocole à part : les faux de `MessageServiceProviding` n'ont pas à
/// connaître un geste que seule la sortie de conversation déclenche.
public protocol AfterReadConsuming: Sendable {
    /// Rend les identifiants que la passerelle a effectivement consommés.
    func consumeAfterRead(conversationId: String, messageIds: [String]) async throws -> [String]
}

public struct ConsumeAfterReadResponse: Decodable, Sendable {
    public let consumed: [String]
}

/// #11221 — « Supprimer pour moi » vaut PARTOUT : le masquage PERSONNEL d'un
/// message (`DELETE /messages/:id/delete-for-me`), que la passerelle diffuse
/// aux autres appareils du lecteur (`message:hidden-for-me`). Protocole à
/// part, comme `AfterReadConsuming` : les faux de `MessageServiceProviding`
/// n'ont pas à connaître un geste qu'un seul site déclenche.
public protocol PersonalMessageHiding: Sendable {
    func hideForMe(messageId: String) async throws
    /// Une SÉLECTION en UNE requête (`DELETE /messages/bulk/delete-for-me`,
    /// 100 ids au plus) : un seul événement part aux autres appareils.
    func hideForMe(messageIds: [String]) async throws
}

/// La réponse de `bulk/delete-for-me` : le compte que la passerelle a
/// effectivement retiré de la vue du lecteur.
public struct PersonalHidingAcknowledgement: Decodable, Sendable {
    public let deletedCount: Int?

    public init(deletedCount: Int?) {
        self.deletedCount = deletedCount
    }
}

public final class MessageService: MessageServiceProviding, AfterReadConsuming, PersonalMessageHiding, Sendable {
    public static let shared = MessageService()
    private let api: APIClientProviding
    /// #23301 — chaque page de messages annonce `identity-ref-messages` et complète ses auteurs réduits avant de
    /// quitter le service : ni le moteur de synchronisation, ni GRDB, ni un écran ne voient une personne vide.
    private let identities: SurfaceIdentityHydrating
    private let windows: HeldMessageWindows

    init(
        api: APIClientProviding = APIClient.shared, identities: SurfaceIdentityHydrating = SurfaceIdentityHydrator.shared,
        windows: HeldMessageWindows = .shared
    ) {
        self.api = api
        self.identities = identities
        self.windows = windows
    }

    /// Bandwidth opt-in (E3, mirror of gateway A3): when `languages` is a
    /// non-empty set, serialize `?languages=fr,en` so the gateway restricts
    /// BOTH text and audio (Prisme) translations to those languages. `nil` /
    /// empty = the historical "all languages" behaviour. The SDK stays
    /// product-agnostic — the *resolution* of which languages (the Prisme set)
    /// is the app's decision, passed here as an opaque list.
    private static func languagesQueryItem(_ languages: [String]?) -> URLQueryItem? {
        guard let languages, !languages.isEmpty else { return nil }
        return URLQueryItem(name: "languages", value: languages.joined(separator: ","))
    }

    /// - Parameter includeTranslations: when `false`, the gateway omits the
    ///   `translations` Json field from each message in the response — used by
    ///   warm-cache refreshes (GRDB already holds them, the socket pushes
    ///   future updates). Defaults to `true` so first-open / cold-start
    ///   call sites keep their existing behaviour.
    /// - Parameter languages: see ``languagesQueryItem(_:)`` — opt-in Prisme
    ///   language filter; `nil` keeps the all-languages default.
    public func list(conversationId: String, offset: Int = 0, limit: Int = 30, includeReplies: Bool = true, includeTranslations: Bool = true, languages: [String]? = nil) async throws -> MessagesAPIResponse {
        var items: [URLQueryItem] = [
            URLQueryItem(name: "limit", value: "\(limit)"),
            URLQueryItem(name: "offset", value: "\(offset)"),
            URLQueryItem(name: "include_replies", value: "\(includeReplies)"),
            URLQueryItem(name: "include_translations", value: "\(includeTranslations)"),
            // Aucun appelant ne lit le nombre total de messages : la passerelle n'a pas à le compter (#26651).
            URLQueryItem(name: "total", value: "false"),
        ]
        if let langItem = Self.languagesQueryItem(languages) { items.append(langItem) }
        if offset == 0, let kept = try await heldWindow(of: conversationId, queryItems: items) { return kept }
        return try await identities.messages {
            try await api.request(ConversationsEndpoint.byIdMessages(id: conversationId), queryItems: items)
        }
    }

    /// La fenêtre récente, tant que la socket en tient les accusés : un 304 quand eux seuls ont bougé (#26651). `nil` :
    /// rien ne les tient, ou la connexion a changé pendant la lecture — la fenêtre se lit entière.
    private func heldWindow(of conversationId: String, queryItems: [URLQueryItem]) async throws -> MessagesAPIResponse? {
        guard let owner = AccountDeletedSignal.owner(ofJWT: api.authToken),
              let claim = windows.claim(.init(owner: owner, conversationId: conversationId, queryItems: queryItems))
        else { return nil }
        let headers = claim.validator.map { ["If-None-Match": $0] }
        do {
            let page = try await ClientCapabilities.announcing(.liveReceipts) {
                try await identities.messages {
                    try await api.requestWithHeaders(
                        ConversationsEndpoint.byIdMessages(id: conversationId), method: "GET", body: nil,
                        queryItems: queryItems, headers: headers)
                }
            }
            windows.keep(page, for: claim)
            return page
        } catch MeeshyError.server(statusCode: 304, _) {
            return windows.page(for: claim)
        }
    }

    public func listBefore(conversationId: String, before: String, limit: Int = 30, includeReplies: Bool = true, includeTranslations: Bool = true, languages: [String]? = nil) async throws -> MessagesAPIResponse {
        var items: [URLQueryItem] = [
            URLQueryItem(name: "before", value: before),
            URLQueryItem(name: "limit", value: "\(limit)"),
            URLQueryItem(name: "include_replies", value: "\(includeReplies)"),
            URLQueryItem(name: "include_translations", value: "\(includeTranslations)"),
        ]
        if let langItem = Self.languagesQueryItem(languages) { items.append(langItem) }
        return try await identities.messages {
            try await api.request(ConversationsEndpoint.byIdMessages(id: conversationId), queryItems: items)
        }
    }

    /// Forward watermark backfill (local-first gap recovery, T9). Returns
    /// messages created strictly *after* `after`, oldest-first (ascending) per
    /// the gateway contract (`buildAfterWatermarkClause`, T8). Unlike
    /// `list(offset:)`, which can only ever surface the newest `limit`
    /// messages, paging this method forward by the high-water mark fills a
    /// missed-message gap of any size contiguously. The instant is serialized
    /// with fractional seconds so a millisecond-precise watermark survives the
    /// round trip.
    public func listAfter(conversationId: String, after: Date, limit: Int = 30, includeReplies: Bool = true, includeTranslations: Bool = true, languages: [String]? = nil) async throws -> MessagesAPIResponse {
        var items: [URLQueryItem] = [
            URLQueryItem(name: "after", value: WireDate.string(from: after)),
            URLQueryItem(name: "limit", value: "\(limit)"),
            URLQueryItem(name: "include_replies", value: "\(includeReplies)"),
            URLQueryItem(name: "include_translations", value: "\(includeTranslations)"),
        ]
        if let langItem = Self.languagesQueryItem(languages) { items.append(langItem) }
        return try await identities.messages {
            try await api.request(ConversationsEndpoint.byIdMessages(id: conversationId), queryItems: items)
        }
    }

    public func listAround(conversationId: String, around: String, limit: Int = 30, includeReplies: Bool = true, includeTranslations: Bool = true, languages: [String]? = nil) async throws -> MessagesAPIResponse {
        var items: [URLQueryItem] = [
            URLQueryItem(name: "around", value: around),
            URLQueryItem(name: "limit", value: "\(limit)"),
            URLQueryItem(name: "include_replies", value: "\(includeReplies)"),
            URLQueryItem(name: "include_translations", value: "\(includeTranslations)"),
        ]
        if let langItem = Self.languagesQueryItem(languages) { items.append(langItem) }
        return try await identities.messages {
            try await api.request(ConversationsEndpoint.byIdMessages(id: conversationId), queryItems: items)
        }
    }

    /// #8095 — `?view=media` : l'INDEX des porteurs de médias, feuilleté par
    /// `before` (id de message) jusqu'à `hasMore == false`. Les traductions
    /// voyagent (la légende d'une pièce descend le Prisme) ; les réponses
    /// citées non — une page d'index ne rend pas de bulle.
    ///
    /// Un serveur antérieur à la vue répond 400 `INVALID_VIEW` : l'erreur
    /// remonte telle quelle, la dégradation est l'affaire de l'appelant.
    public func listMedia(
        conversationId: String, kinds: [ConversationMediaKind] = [.visual], query: String? = nil,
        before: String?, limit: Int = 50, languages: [String]? = nil
    ) async throws -> MessagesAPIResponse {
        var items: [URLQueryItem] = [
            URLQueryItem(name: "view", value: "media"),
            URLQueryItem(name: "limit", value: "\(limit)"),
            URLQueryItem(name: "include_replies", value: "false"),
            URLQueryItem(name: "include_translations", value: "true"),
        ]
        if let kindsItem = Self.mediaKindsQueryItem(kinds) { items.append(kindsItem) }
        if let queryItem = Self.mediaSearchQueryItem(query) { items.append(queryItem) }
        if let before { items.append(URLQueryItem(name: "before", value: before)) }
        if let langItem = Self.languagesQueryItem(languages) { items.append(langItem) }
        return try await identities.messages {
            try await api.request(ConversationsEndpoint.byIdMessages(id: conversationId), queryItems: items)
        }
    }

    /// La longueur minimale d'une recherche que la passerelle accepte
    /// (`LONGUEUR_MINIMALE_RECHERCHE`) — en deçà, elle répond 400.
    public static let minimumMediaSearchLength = 2

    /// `kinds=` n'est envoyé que s'il diffère du défaut serveur : l'appel de
    /// #8100 (visuel seul) reste celui qu'une passerelle antérieure à #8098
    /// comprend.
    static func mediaKindsQueryItem(_ kinds: [ConversationMediaKind]) -> URLQueryItem? {
        let unique = kinds.reduce(into: [ConversationMediaKind]()) { acc, kind in
            if !acc.contains(kind) { acc.append(kind) }
        }
        guard !unique.isEmpty, unique != [ConversationMediaKind.serverDefault] else { return nil }
        return URLQueryItem(name: "kinds", value: unique.map(\.rawValue).joined(separator: ","))
    }

    /// `q=` est rogné ; trop court, il n'est pas envoyé — le genre entier se
    /// sert plutôt qu'un refus 400.
    static func mediaSearchQueryItem(_ query: String?) -> URLQueryItem? {
        guard let trimmed = query?.trimmingCharacters(in: .whitespacesAndNewlines),
              trimmed.count >= minimumMediaSearchLength else { return nil }
        return URLQueryItem(name: "q", value: trimmed)
    }

    public func send(conversationId: String, request: SendMessageRequest) async throws -> SendMessageResponseData {
        let response: APIResponse<SendMessageResponseData> = try await api.post(
            ConversationsEndpoint.byIdMessages(id: conversationId), body: request
        )
        return response.data
    }

    public func edit(messageId: String, content: String) async throws -> APIMessage {
        try await edit(messageId: messageId, content: content, originalLanguage: nil)
    }

    public func edit(messageId: String, content: String, originalLanguage: String?) async throws -> APIMessage {
        struct EditBody: Encodable { let content: String; let originalLanguage: String? }
        let body = EditBody(content: content, originalLanguage: originalLanguage)
        let response: APIResponse<APIMessage> = try await api.put(MessagesEndpoint.byMessageId(messageId: messageId), body: body)
        return response.data
    }

    public func delete(conversationId: String, messageId: String) async throws {
        try await delete(conversationId: conversationId, messageId: messageId, reason: nil)
    }

    public func delete(conversationId: String, messageId: String, reason: String?) async throws {
        try await api.deleteRemovingContent(ConversationsEndpoint.byIdMessagesByMessageId(id: conversationId, messageId: messageId), reason: reason)
    }

    public func hideForMe(messageId: String) async throws {
        let _: APIResponse<[String: Bool]> = try await api.delete(MessagesEndpoint.byMessageIdDeleteForMe(messageId: messageId))
    }

    public func hideForMe(messageIds: [String]) async throws {
        struct Body: Encodable { let messageIds: [String] }
        let _: APIResponse<PersonalHidingAcknowledgement> = try await api.delete(
            MessagesEndpoint.bulkDeleteForMe, body: Body(messageIds: messageIds)
        )
    }

    public func pin(conversationId: String, messageId: String) async throws {
        struct Empty: Encodable {}
        let _: APIResponse<DiscardedResponseBody> = try await api.put(ConversationsEndpoint.byIdMessagesByMessageIdPin(id: conversationId, messageId: messageId), body: Empty())
    }

    public func unpin(conversationId: String, messageId: String) async throws {
        let _: APIResponse<[String: Bool]> = try await api.delete(ConversationsEndpoint.byIdMessagesByMessageIdPin(id: conversationId, messageId: messageId))
    }

    public func consumeViewOnce(conversationId: String, messageId: String) async throws -> ConsumeViewOnceResponse {
        struct Empty: Encodable {}
        let response: APIResponse<ConsumeViewOnceResponse> = try await api.post(
            ConversationsEndpoint.byIdMessagesByMessageIdConsume(id: conversationId, messageId: messageId), body: Empty()
        )
        return response.data
    }

    public func consumeAfterRead(conversationId: String, messageIds: [String]) async throws -> [String] {
        struct Body: Encodable { let messageIds: [String] }
        let response: APIResponse<ConsumeAfterReadResponse> = try await api.post(
            ConversationsEndpoint.byIdMessagesAfterReadConsume(id: conversationId), body: Body(messageIds: messageIds)
        )
        return response.data.consumed
    }

    public func search(conversationId: String, query: String, limit: Int = 20) async throws -> MessagesAPIResponse {
        try await api.request(
            ConversationsEndpoint.byIdMessagesSearch(id: conversationId),
            queryItems: [
                URLQueryItem(name: "q", value: query),
                URLQueryItem(name: "limit", value: "\(limit)"),
            ]
        )
    }

    public func searchWithCursor(conversationId: String, query: String, cursor: String) async throws -> MessagesAPIResponse {
        try await api.request(
            ConversationsEndpoint.byIdMessagesSearch(id: conversationId),
            queryItems: [
                URLQueryItem(name: "q", value: query),
                URLQueryItem(name: "cursor", value: cursor),
            ]
        )
    }
}

// MARK: - Backward-compat overloads

/// Forwarding overloads keep every pre-`languages` call site compiling
/// unchanged. Two arities are provided per method:
///   - 5-arg (with `includeTranslations`, no `languages`) → forwards
///     `languages: nil` (the all-languages default). Used by warm-cache-aware
///     sites like `ConversationViewModel.refreshMessagesFromAPI`.
///   - 4-arg (no `includeTranslations`, no `languages`) → forwards
///     `includeTranslations: true, languages: nil` (historical behaviour).
/// New, bandwidth-aware sites call the 6-arg canonical method with an explicit
/// Prisme `languages` set (E3) to filter translations server-side (gateway A3).
public extension MessageServiceProviding {
    func list(conversationId: String, offset: Int, limit: Int, includeReplies: Bool, includeTranslations: Bool) async throws -> MessagesAPIResponse {
        try await list(
            conversationId: conversationId, offset: offset, limit: limit,
            includeReplies: includeReplies, includeTranslations: includeTranslations, languages: nil
        )
    }
 

    func listBefore(conversationId: String, before: String, limit: Int, includeReplies: Bool, includeTranslations: Bool) async throws -> MessagesAPIResponse {
        try await listBefore(
            conversationId: conversationId, before: before, limit: limit,
            includeReplies: includeReplies, includeTranslations: includeTranslations, languages: nil
        )
    } 
    func listAfter(conversationId: String, after: Date, limit: Int, includeReplies: Bool, includeTranslations: Bool) async throws -> MessagesAPIResponse {
        try await listAfter(
            conversationId: conversationId, after: after, limit: limit,
            includeReplies: includeReplies, includeTranslations: includeTranslations, languages: nil
        )
    }
 

    func listAround(conversationId: String, around: String, limit: Int, includeReplies: Bool, includeTranslations: Bool) async throws -> MessagesAPIResponse {
        try await listAround(
            conversationId: conversationId, around: around, limit: limit,
            includeReplies: includeReplies, includeTranslations: includeTranslations, languages: nil
        )
    } 
}
