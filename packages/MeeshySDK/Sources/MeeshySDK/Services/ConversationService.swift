import Foundation

// MARK: - Page Result

/// Cursor-paginated page of conversations exposed at the SDK boundary.
/// The opaque `nextCursor` is the gateway-provided id of the last
/// conversation in this page (it filters the next request by
/// `lastMessageAt < cursor.lastMessageAt`). Callers must treat it as
/// opaque — the cursor value is not stable across sessions or
/// re-orderings.
///
/// `rawItems` carries the unconverted gateway payload alongside the
/// already-enriched `items`. ConversationListViewModel uses it to seed
/// presence (which needs the per-participant `isOnline`/`lastActiveAt`
/// fields the domain model strips), and the rest of the app only ever
/// touches `items`.
public struct ConversationPage: Sendable {
    public let items: [MeeshyConversation]
    public let rawItems: [APIConversation]
    public let nextCursor: String?
    public let hasMore: Bool

    public init(
        items: [MeeshyConversation],
        rawItems: [APIConversation] = [],
        nextCursor: String?,
        hasMore: Bool
    ) {
        self.items = items
        self.rawItems = rawItems
        self.nextCursor = nextCursor
        self.hasMore = hasMore
    }
}

// MARK: - Internal Response Decoding

/// Top-level shape returned by `GET /conversations`. The gateway returns
/// `pagination` (offset-based) AND `cursorPagination` (cursor-based) at
/// the root of the body, which the generic `PaginatedAPIResponse` cannot
/// represent (it would only decode the offset block). We pull both here
/// and let `listPage` prefer the cursor metadata.
struct ConversationListResponseBody: Decodable {
    let success: Bool
    let data: [APIConversation]
    let pagination: OffsetPagination?
    let cursorPagination: CursorPagination?
    let error: String?
}

/// Corps de `PATCH …/rights` quand seul `historyVisibleFrom` est écrit.
///
/// L'encodage synthétisé de Swift pour un `String?` appelle
/// `encodeIfPresent`, qui OMET la clé quand la valeur est `nil` — exactement
/// l'inverse de ce qu'il faut ici : retirer l'octroi doit envoyer `null`
/// explicite, pas absenter la clé (le gateway distingue les deux). D'où
/// l'`encode(to:)` manuel, qui passe par `encode(_:forKey:)` — l'overload
/// générique sur `Optional<String>: Encodable`, qui écrit `null` via
/// `encodeNil()` quand la valeur est `nil`.
private struct HistoryGrantBody: Encodable {
    let historyVisibleFrom: String?

    enum CodingKeys: String, CodingKey { case historyVisibleFrom }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(historyVisibleFrom, forKey: .historyVisibleFrom)
    }
}

/// La réponse de `DELETE /conversations/:id/obsolete` (#14643) : dates ISO 8601.
public struct ConversationObsoleteResult: Decodable, Sendable, Equatable {
    public let conversationId: String
    public let obsoletedAt: String
    public let purgeAfter: String

    public init(conversationId: String, obsoletedAt: String, purgeAfter: String) {
        self.conversationId = conversationId
        self.obsoletedAt = obsoletedAt
        self.purgeAfter = purgeAfter
    }
}

// MARK: - Protocol

public protocol ConversationServiceProviding: Sendable {
    func list(offset: Int, limit: Int) async throws -> OffsetPaginatedAPIResponse<[APIConversation]>
    func listPage(before cursor: String?, limit: Int, currentUserId: String) async throws -> ConversationPage
    /// `GET /conversations/search?q=` — recherche serveur par titre ou nom de
    /// participant, au-delà de la première page chargée localement. Renvoie
    /// des `APIConversation` brutes (pas de `currentUserId` ici) : l'appelant
    /// les projette via `toConversation(currentUserId:)` quand il en a besoin.
    func search(query: String) async throws -> [APIConversation]
    func getById(_ conversationId: String) async throws -> APIConversation
    /// `GET /conversations/:id` dont un refus 4xx garde le code de la
    /// passerelle (`TypedRefusals`) : un 404 SERVI se distingue de celui d'un
    /// intermédiaire (#14693). Les autres appelants gardent `getById`.
    func getByIdTypedRefusals(_ conversationId: String) async throws -> APIConversation
    /// Un seul champ de la fiche, aux refus typés, sans charger les participants (#26658).
    func facts(_ field: ConversationFacts.Field, of conversationId: String) async throws -> ConversationFacts
    func create(type: String, title: String?, participantIds: [String]) async throws -> CreateConversationResponse
    func delete(conversationId: String) async throws
    /// `DELETE /conversations/:id/obsolete` (#14643) — rend la conversation
    /// OBSOLÈTE : son contenu est effacé pour tous. Idempotent ; la passerelle
    /// refuse en 403 un lecteur qui n'en est pas administrateur.
    func obsolete(conversationId: String) async throws -> ConversationObsoleteResult
    func markRead(conversationId: String) async throws
    func markAsReceived(conversationId: String) async throws
    func markUnread(conversationId: String) async throws
    func getParticipants(conversationId: String, limit: Int, cursor: String?) async throws -> PaginatedAPIResponse<[APIParticipant]>
    func deleteForMe(conversationId: String) async throws
    func listSharedWith(userId: String, limit: Int) async throws -> [APIConversation]
    func findDirectWith(userId: String) async throws -> APIConversation?
    /// Les tête-à-tête existants avec `userId`, le plus récent d'abord : le
    /// choix du chiffré revient à l'appelant, qui a la mémoire (#13006).
    func findDirectsWith(userId: String) async throws -> [APIConversation]
    func removeParticipant(conversationId: String, key: String) async throws
    func updateParticipantRole(conversationId: String, userId: String, role: String) async throws
    func update(
        conversationId: String,
        title: String?,
        description: String?,
        avatar: String?,
        banner: String?,
        defaultWriteRole: String?,
        isAnnouncementChannel: Bool?,
        slowModeSeconds: Int?,
        autoTranslateEnabled: Bool?
    ) async throws -> APIConversation
    func leave(conversationId: String) async throws
    func banParticipant(conversationId: String, key: String) async throws
    @discardableResult
    func unbanParticipant(conversationId: String, key: String) async throws -> ParticipantUnbanOutcome
    /// `GET /conversations/:id/participants/banned` (#23697) — modérateur et
    /// au-dessus ; la passerelle refuse en 403 un simple membre.
    func listBannedParticipants(conversationId: String) async throws -> [BannedParticipant]
}

public final class ConversationService: ConversationServiceProviding, Sendable {
    public static let shared = ConversationService()
    private let api: APIClientProviding
    /// `GET /conversations` peut servir des personnes réduites (`identity-ref`, #23276) : chaque lecture de la
    /// route les complète ici, avant qu'un appelant ne les convertisse ou ne les écrive en cache.
    private let identities: ConversationIdentityHydrating
    private let receipts: ConversationReceiptWriter

    init(api: APIClientProviding = APIClient.shared,
         identities: ConversationIdentityHydrating = ConversationIdentityHydrator.shared,
         capabilities: GatewayCapabilityMemory = .shared) {
        self.api = api
        self.identities = identities
        self.receipts = ConversationReceiptWriter(api: api, capabilities: capabilities)
    }

    public func list(offset: Int = 0, limit: Int = 30) async throws -> OffsetPaginatedAPIResponse<[APIConversation]> {
        try await identities.hydrate(await api.offsetPaginatedRequest(ConversationsEndpoint.root, offset: offset, limit: limit))
    }

    /// Cursor-based pagination over the user's conversations. Pass
    /// `cursor=nil` to fetch the first page; subsequent pages forward
    /// the previous response's `nextCursor`. The gateway resolves the
    /// cursor to the conversation's `lastMessageAt` and filters
    /// `lastMessageAt < cursor.lastMessageAt`, so pages never overlap
    /// even when new messages bump rows during scroll.
    ///
    /// Returns a `ConversationPage` with already-enriched
    /// `MeeshyConversation` items. The `currentUserId` is required to
    /// resolve the "other participant" of direct conversations and the
    /// caller-relative metadata (unread, isPinned, role) embedded in the
    /// row. Pass an empty string only when the caller will discard the
    /// derived display name (e.g. signed-out flows that should not call
    /// this in the first place).
    public func listPage(
        before cursor: String? = nil,
        limit: Int = 30,
        currentUserId: String = ""
    ) async throws -> ConversationPage {
        var queryItems: [URLQueryItem] = [URLQueryItem(name: "limit", value: "\(limit)")]
        if let cursor, !cursor.isEmpty {
            queryItems.append(URLQueryItem(name: "before", value: cursor))
        }
        let (body, served) = try await identities.hydrate(fetching: { () async throws -> ConversationListResponseBody in
            try await api.request(ConversationsEndpoint.root, queryItems: queryItems)
        }, conversations: \.data)
        let items = served.map { $0.toConversation(currentUserId: currentUserId) }
        // Prefer cursorPagination meta when present (modern gateway
        // responses always include it). Fall back to the offset
        // pagination's hasMore as a last-ditch guard so a malformed
        // payload doesn't pin the list at "no more pages" forever.
        let nextCursor = body.cursorPagination?.nextCursor
        let hasMore = body.cursorPagination?.hasMore
            ?? body.pagination?.hasMore
            ?? (items.count == limit)
        return ConversationPage(
            items: items,
            rawItems: served,
            nextCursor: nextCursor,
            hasMore: hasMore
        )
    }

    /// `GET /conversations/search?q=` — pas de pagination côté serveur (le
    /// gateway renvoie tous les résultats matchés en une passe), donc pas de
    /// `limit`/`offset` à transmettre ici.
    public func search(query: String) async throws -> [APIConversation] {
        let response: APIResponse<[APIConversation]> = try await api.request(
            ConversationsEndpoint.search,
            queryItems: [URLQueryItem(name: "q", value: query)]
        )
        return response.data
    }

    public func getById(_ conversationId: String) async throws -> APIConversation {
        let response: APIResponse<APIConversation> = try await api.request(
            ConversationsEndpoint.byId(id: conversationId)
        )
        return response.data
    }

    public func getByIdTypedRefusals(_ conversationId: String) async throws -> APIConversation {
        let response: APIResponse<APIConversation> = try await api.request(
            TypedRefusals(ConversationsEndpoint.byId(id: conversationId))
        )
        return response.data
    }

    /// Une passerelle qui ne connaît pas ce champ le refuse en 400, une autre l'omettrait : la fiche complète répond alors.
    public func facts(_ field: ConversationFacts.Field, of conversationId: String) async throws -> ConversationFacts {
        do {
            let response: APIResponse<ConversationFacts> = try await api.request(
                TypedRefusals(ConversationsEndpoint.byId(id: conversationId)),
                queryItems: [URLQueryItem(name: "fields", value: field.rawValue)]
            )
            if response.data.served.contains(field) { return response.data }
        } catch MeeshyError.rejected(let refusal) where refusal.statusCode == 400 {}
        return ConversationFacts(try await getByIdTypedRefusals(conversationId))
    }

    /// `GET /conversations/:id/engagement` — « N (M) 🔥 » du lecteur dans
    /// cette conversation (#8906). Zéros tant qu'il n'y a rien gagné.
    public func engagement(conversationId: String) async throws -> ConversationEngagementSnapshot {
        let response: APIResponse<ConversationEngagementSnapshot> = try await api.request(
            ConversationsEndpoint.byIdEngagement(id: conversationId)
        )
        return response.data
    }

    public func create(type: String, title: String? = nil, participantIds: [String]) async throws -> CreateConversationResponse {
        try await create(type: type, title: title, participantIds: participantIds, encryptionMode: nil)
    }

    /// La création qui porte le mode choisi sur l'écran de création ; `nil`
    /// n'envoie rien et la passerelle pose `server`.
    public func create(
        type: String,
        title: String? = nil,
        participantIds: [String],
        encryptionMode: ConversationCreationEncryption.Mode?
    ) async throws -> CreateConversationResponse {
        let body = CreateConversationRequest(
            type: type, title: title, participantIds: participantIds, encryptionMode: encryptionMode
        )
        let response: APIResponse<CreateConversationResponse> = try await api.post(ConversationsEndpoint.root, body: body)
        return response.data
    }

    public func delete(conversationId: String) async throws {
        let _: APIResponse<[String: Bool]> = try await api.delete(ConversationsEndpoint.byId(id: conversationId))
    }

    public func obsolete(conversationId: String) async throws -> ConversationObsoleteResult {
        let response: APIResponse<ConversationObsoleteResult> = try await api.request(
            ConversationsEndpoint.byIdObsolete(id: conversationId), method: "DELETE", body: nil, queryItems: nil
        )
        return response.data
    }

    public func markRead(conversationId: String) async throws {
        try await receipts.write(.read, conversationId: conversationId)
    }

    public func markAsReceived(conversationId: String) async throws {
        try await receipts.write(.received, conversationId: conversationId)
    }

    /// La reponse est ignoree : `SimpleAPIResponse` ne lit pas `data`, dont la forme varie d'un endpoint a l'autre.
    public func markUnread(conversationId: String) async throws {
        let _: SimpleAPIResponse = try await api.request(ConversationsEndpoint.byIdMarkUnread(id: conversationId), method: "POST")
    }

    public func getParticipants(conversationId: String, limit: Int = 100, cursor: String? = nil) async throws -> PaginatedAPIResponse<[APIParticipant]> {
        var queryItems = [URLQueryItem(name: "limit", value: "\(limit)")]
        if let cursor {
            queryItems.append(URLQueryItem(name: "cursor", value: cursor))
        }
        return try await api.request(
            ConversationsEndpoint.byIdParticipants(id: conversationId),
            queryItems: queryItems
        )
    }

    /// Fiche d'un participant — la seule surface de profil des visiteurs SANS
    /// COMPTE, qui n'ont pas de page `/u/{pseudo}`.
    ///
    /// Le gateway décide seul de ce qu'il sert : les coordonnées (`email`,
    /// `birthday`) arrivent `nil` à un membre ordinaire. Le client ne refait
    /// jamais cet arbitrage — il rendrait un secret dépendant de la vue.
    public func getParticipantProfile(
        conversationId: String,
        participantId: String
    ) async throws -> ConversationParticipantProfile {
        let response: APIResponse<ConversationParticipantProfile> = try await api.request(
            ConversationsEndpoint.byIdParticipantsByParticipantIdProfile(id: conversationId, participantId: participantId)
        )
        return response.data
    }

    /// Accorder ou retirer un droit à un visiteur sans compte.
    ///
    /// N'envoie QUE les droits nommés : la surcharge est un delta côté gateway,
    /// et lui poster les huit gèlerait les sept autres à leur valeur du moment —
    /// ils cesseraient de suivre les conditions du join.
    ///
    /// Rend les droits RÉSOLUS après écriture. Un appelant affiche un état, pas
    /// une différence : recomposer la résolution côté client en tiendrait un
    /// second énoncé.
    ///
    /// Réservé aux administrateurs et modérateurs — le gateway le vérifie, et
    /// c'est lui qui décide : un appel non autorisé lève, il ne se prévient pas.
    public func updateParticipantRights(
        conversationId: String,
        participantId: String,
        rights: [String: Bool]
    ) async throws -> ParticipantEntryCapabilities {
        let response: APIResponse<ParticipantRightsUpdateResult> = try await api.patch(
            ConversationsEndpoint.byIdParticipantsByParticipantIdRights(id: conversationId, participantId: participantId),
            body: rights
        )
        return response.data.rights
    }

    /// Pose ou retire l'octroi d'historique par DATE sur un participant.
    ///
    /// Distinct de `updateParticipantRights` : ce levier vaut pour TOUT
    /// participant (inscrit compris), pas seulement les visiteurs sans compte,
    /// et sa permission d'écriture est plus étroite côté gateway (admin/creator,
    /// jamais modérateur) — le gateway le vérifie, il ne se prévient pas.
    ///
    /// `historyVisibleFrom: nil` retire l'octroi et DOIT voyager comme un
    /// `null` JSON explicite, jamais comme une clé absente : le corps distingue
    /// les deux (absente = ne touche à rien, `null` = retire), et le body
    /// encodé ici écrit toujours la clé.
    ///
    /// La date posée est NORMALISÉE au jour (`historyGrantFloor`) : ce levier
    /// est un octroi par DATE, et l'instant brut d'un sélecteur de date masque
    /// la matinée du jour choisi. Voir le doc-comment de `historyGrantFloor`.
    public func updateHistoryGrant(
        conversationId: String,
        participantId: String,
        historyVisibleFrom: Date?
    ) async throws -> Date? {
        let iso = historyVisibleFrom
            .map { Self.historyGrantFloor(for: $0) }
            .map(WireDate.string(from:))
        let response: APIResponse<ParticipantHistoryGrantUpdateResult> = try await api.patch(
            ConversationsEndpoint.byIdParticipantsByParticipantIdRights(id: conversationId, participantId: participantId),
            body: HistoryGrantBody(historyVisibleFrom: iso)
        )
        return response.data.historyVisibleFrom
    }

    /// L'instant que porte un octroi « voit l'historique depuis le <jour> ».
    ///
    /// Le gateway applique le plancher en `createdAt >= instant`. Envoyer
    /// l'instant BRUT rendu par un sélecteur de DATE poserait donc le plancher
    /// en MILIEU de journée : SwiftUI conserve l'heure de la valeur précédente
    /// sous `displayedComponents: [.date]`, si bien que « depuis le 15 » choisi
    /// à 14h32 masquait toute la matinée du 15 — un octroi qui ne tient pas la
    /// phrase qu'il affiche.
    ///
    /// Le jour retenu est celui que l'utilisateur a VU (calendrier LOCAL) ;
    /// l'instant envoyé est son minuit UTC. C'est exactement ce que le web
    /// compose depuis `<input type="date">`
    /// (`new Date(\`${value}T00:00:00.000Z\`)`, `ParticipantProfileCard.tsx`) —
    /// même geste, même plancher, dimension 6. Tronquer en UTC l'instant brut
    /// ne marcherait PAS : le soir, sur un fuseau à l'ouest, le jour UTC est
    /// déjà le suivant, et le plancher sauterait d'un jour entier.
    ///
    /// Borné au présent, parce que le gateway refuse un plancher futur
    /// (`historyVisibleFrom must not be in the future`) et que minuit UTC du
    /// jour local est à venir sur un fuseau très à l'est.
    public static func historyGrantFloor(
        for selection: Date,
        calendar: Calendar = .current,
        now: Date = Date()
    ) -> Date {
        let day = calendar.dateComponents([.year, .month, .day], from: selection)
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = TimeZone(secondsFromGMT: 0) ?? calendar.timeZone
        guard let midnight = utc.date(from: day) else { return min(selection, now) }
        return min(midnight, now)
    }

    public func deleteForMe(conversationId: String) async throws {
        let _: APIResponse<[String: Bool]> = try await api.delete(
            ConversationsEndpoint.byIdDeleteForMe(id: conversationId)
        )
    }

    /// Retire un membre de la conversation.
    ///
    /// `key` est un **`User.id` OU un `Participant.id`** : le gateway résout la
    /// cible sous les deux colonnes, ce qui rend expulsable un visiteur venu par
    /// un lien partagé — il n'a aucune ligne `User`, et son `Participant.id` est
    /// sa seule identité.
    ///
    /// Le paramètre s'appelait `userId` et n'acceptait que la première forme ;
    /// l'écriture passait alors par un `updateMany` qui, ne trouvant aucune
    /// ligne, **répondait 200 sans avoir rien fait**. Elle passe désormais par un
    /// `update` sur la ligne résolue : une expulsion qui ne trouve pas sa cible
    /// échoue au lieu de mentir.
    public func removeParticipant(conversationId: String, key: String) async throws {
        let _: APIResponse<DiscardedResponseBody> = try await api.request(
            ConversationsEndpoint.byIdParticipantsByUserId(id: conversationId, userId: key),
            method: "DELETE"
        )
    }

    /// Change le rang d'un membre. Le segment d'URL est un **`User.id`**, jamais
    /// un `Participant.id` : le gateway filtre sur `where: { conversationId,
    /// userId }`, et un `Participant.id` y répond 404 « Participant not found ».
    ///
    /// Le paramètre s'appelait `participantId`, et c'est ce nom qui a produit
    /// l'erreur : la voisine `updateParticipantRights` attend, elle, un vrai
    /// `Participant.id`. Les deux natures coexistent à un segment près — le nom
    /// du paramètre est le seul endroit où la différence peut se lire.
    ///
    /// Un visiteur SANS COMPTE n'a pas de `User.id` et n'est donc pas
    /// promouvable : ses droits passent par `updateParticipantRights`.
    public func updateParticipantRole(conversationId: String, userId: String, role: String) async throws {
        struct RoleBody: Encodable { let role: String }
        let _: APIResponse<DiscardedResponseBody> = try await api.patch(
            ConversationsEndpoint.byIdParticipantsByUserIdRole(id: conversationId, userId: userId),
            body: RoleBody(role: role.lowercased())
        )
    }

    public func update(
        conversationId: String,
        title: String? = nil,
        description: String? = nil,
        avatar: String? = nil,
        banner: String? = nil,
        defaultWriteRole: String? = nil,
        isAnnouncementChannel: Bool? = nil,
        slowModeSeconds: Int? = nil,
        autoTranslateEnabled: Bool? = nil
    ) async throws -> APIConversation {
        struct UpdateConversationRequest: Encodable {
            let title: String?
            let description: String?
            let avatar: String?
            let banner: String?
            let defaultWriteRole: String?
            let isAnnouncementChannel: Bool?
            let slowModeSeconds: Int?
            let autoTranslateEnabled: Bool?

            func encode(to encoder: Encoder) throws {
                var container = encoder.container(keyedBy: CodingKeys.self)
                if let title { try container.encode(title, forKey: .title) }
                if let description { try container.encode(description, forKey: .description) }
                if let avatar { try container.encode(avatar, forKey: .avatar) }
                if let banner { try container.encode(banner, forKey: .banner) }
                if let defaultWriteRole { try container.encode(defaultWriteRole, forKey: .defaultWriteRole) }
                if let isAnnouncementChannel { try container.encode(isAnnouncementChannel, forKey: .isAnnouncementChannel) }
                if let slowModeSeconds { try container.encode(slowModeSeconds, forKey: .slowModeSeconds) }
                if let autoTranslateEnabled { try container.encode(autoTranslateEnabled, forKey: .autoTranslateEnabled) }
            }

            enum CodingKeys: String, CodingKey {
                case title, description, avatar, banner
                case defaultWriteRole, isAnnouncementChannel, slowModeSeconds, autoTranslateEnabled
            }
        }
        let body = UpdateConversationRequest(
            title: title,
            description: description,
            avatar: avatar,
            banner: banner,
            defaultWriteRole: defaultWriteRole,
            isAnnouncementChannel: isAnnouncementChannel,
            slowModeSeconds: slowModeSeconds,
            autoTranslateEnabled: autoTranslateEnabled
        )
        let response: APIResponse<UpdateConversationResponse> = try await api.put(
            ConversationsEndpoint.byId(id: conversationId), body: body)
        return response.data.toAPIConversation()
    }

    public func leave(conversationId: String) async throws {
        let _: APIResponse<LeaveConversationResponse> = try await api.request(
            ConversationsEndpoint.byIdLeave(id: conversationId),
            method: "POST"
        )
    }

    /// Bannit un participant : le sort de la conversation ET **ferme le lien de
    /// partage par lequel il est entré**. Sortir quelqu'un sans fermer sa porte
    /// ne protège de rien — il revient par le même lien sous un autre
    /// pseudonyme, et un visiteur sans compte n'a que ce chemin.
    ///
    /// Ce qui est fermé, c'est la porte, pas la salle : les personnes déjà
    /// entrées par ce lien restent membres.
    ///
    /// `key` : `User.id` OU `Participant.id` — voir `removeParticipant`.
    public func banParticipant(conversationId: String, key: String) async throws {
        let _: APIResponse<DiscardedResponseBody> = try await api.request(
            ConversationsEndpoint.byIdParticipantsByUserIdBan(id: conversationId, userId: key),
            method: "PATCH"
        )
    }

    /// Lève le bannissement. Le lien fermé par le bannissement n'est PAS rouvert :
    /// c'est une décision séparée, qui se prend sur l'écran des liens.
    ///
    /// `key` : `User.id` OU `Participant.id` — voir `removeParticipant`.
    /// Rend ce que la passerelle dit de l'appartenance (#23697) : rendue, ou
    /// retenue avec sa cause.
    @discardableResult
    public func unbanParticipant(conversationId: String, key: String) async throws -> ParticipantUnbanOutcome {
        let response: APIResponse<ParticipantUnbanOutcome> = try await api.request(
            ConversationsEndpoint.byIdParticipantsByUserIdUnban(id: conversationId, userId: key),
            method: "PATCH"
        )
        return response.data
    }

    /// Les bannis de la conversation, le plus récent d'abord : la seule lecture
    /// où une ligne fermée par un bannissement reparaît (#23697). Une ligne
    /// illisible tombe seule.
    public func listBannedParticipants(conversationId: String) async throws -> [BannedParticipant] {
        let response: APIResponse<LossyDecodableArray<BannedParticipant>> = try await api.request(
            ConversationsEndpoint.byIdParticipantsBanned(id: conversationId)
        )
        return response.data.elements
    }

    /// Récupère les conversations en commun avec un utilisateur spécifique
    public func listSharedWith(userId: String, limit: Int = 50) async throws -> [APIConversation] {
        try await identities.hydrate(fetching: { () async throws -> APIResponse<[APIConversation]> in
            try await api.request(ConversationsEndpoint.root, queryItems: [
                URLQueryItem(name: "withUserId", value: userId),
                URLQueryItem(name: "limit", value: "\(limit)")
            ])
        }, conversations: \.data).conversations
    }

    /// Le tête-à-tête existant avec `userId`, ou `nil` : le chiffré de bout en
    /// bout d'abord, sinon le plus récent (#13006, même règle que
    /// `POST /conversations`, #12966). La liste ne trie que par activité : une
    /// page d'un seul rendait le tête-à-tête lisible dès qu'il était le plus
    /// récent.
    public func findDirectWith(userId: String) async throws -> APIConversation? {
        DirectPairChoice.preferred(among: try await findDirectsWith(userId: userId))
    }

    public func findDirectsWith(userId: String) async throws -> [APIConversation] {
        try await identities.hydrate(fetching: { () async throws -> APIResponse<[APIConversation]> in
            try await api.request(ConversationsEndpoint.root, queryItems: [
                URLQueryItem(name: "type", value: "direct"),
                URLQueryItem(name: "withUserId", value: userId),
                URLQueryItem(name: "limit", value: "\(DirectPairChoice.candidateLimit)")
            ])
        }, conversations: \.data).conversations
    }
}

public extension ConversationServiceProviding {
    /// Un service qui ne sait pas lister les bannis n'en montre aucun.
    func listBannedParticipants(conversationId: String) async throws -> [BannedParticipant] { [] }

    /// Un service qui ne sait rendre qu'un tête-à-tête n'en rend qu'un.
    func findDirectsWith(userId: String) async throws -> [APIConversation] {
        try await findDirectWith(userId: userId).map { [$0] } ?? []
    }

    /// Un service qui ne type pas ses refus rend la forme opaque, qu'un
    /// appelant prudent lit comme transitoire.
    func getByIdTypedRefusals(_ conversationId: String) async throws -> APIConversation {
        try await getById(conversationId)
    }

    /// Un service qui ne sait lire que la fiche en tire le champ.
    func facts(_ field: ConversationFacts.Field, of conversationId: String) async throws -> ConversationFacts {
        ConversationFacts(try await getByIdTypedRefusals(conversationId))
    }
}

// MARK: - Response Types

struct LeaveConversationResponse: Decodable {
    let conversationId: String
    let leftAt: String
}

