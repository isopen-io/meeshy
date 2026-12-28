import Foundation

// MARK: - Les messages, le fil et les commentaires dont les personnes sont réduites (#23294, #23301)

/// Une page de messages, du fil ou de commentaires servie à un client qui annonce la capacité de sa surface réduit une
/// personne connue à `{ id, identityVersion }` (#23294) — seulement quand ce qui est servi EST l'identité du compte.
/// Ces extensions disent qui est réduit et le complètent depuis ce que le client sait, AVANT toute conversion ou
/// écriture en cache : aucune surface en aval n'a à le savoir.
extension APIMessageSender {
    /// Le compte que l'auteur désigne, tel que la passerelle le compte : `userId`, sinon `id`.
    var identityAccount: String { userId.flatMap { $0.isEmpty ? nil : $0 } ?? id }

    /// Réduit : une version servie, et ni pseudo, ni nom, ni avatar, ni contour.
    var identityRef: IdentityRef? {
        guard let identityVersion, username == nil, displayName == nil, avatar == nil, profileDecor == nil,
              !identityAccount.isEmpty else { return nil }
        return IdentityRef(id: identityAccount, identityVersion: identityVersion)
    }

    func hydrated(from lookup: (String) -> KnownPerson?) -> APIMessageSender {
        guard let ref = identityRef, let known = lookup(ref.id) else { return self }
        var sender = self
        sender.username = known.username
        sender.displayName = known.name
        sender.avatar = known.avatarURL
        sender.profileDecor = known.ring.map { ServedProfileDecor(avatarRing: $0) }
        return sender
    }
}

extension APIAuthor {
    var identityRef: IdentityRef? {
        guard let identityVersion, username == nil, displayName == nil, avatar == nil, profileDecor == nil,
              !id.isEmpty else { return nil }
        return IdentityRef(id: id, identityVersion: identityVersion)
    }

    /// L'identité COMPLÈTE d'un auteur servi entier avec sa version : ce que le cache apprend de la charge. Un auteur
    /// de post ou de commentaire est toujours servi avec l'identité de son compte (`servedPerson`), jamais un nom local.
    var servedIdentity: KnownPerson? {
        guard let identityVersion, identityRef == nil, !id.isEmpty else { return nil }
        return KnownPerson(id: id, name: displayName, username: username, avatarURL: avatar,
                           ring: profileDecor?.avatarRing, identityVersion: identityVersion)
    }

    func hydrated(from lookup: (String) -> KnownPerson?) -> APIAuthor {
        guard let ref = identityRef, let known = lookup(ref.id) else { return self }
        var author = self
        author.username = known.username
        author.displayName = known.name
        author.avatar = known.avatarURL
        author.profileDecor = known.ring.map { ServedProfileDecor(avatarRing: $0) }
        return author
    }
}

extension APIMessage {
    func hydratingIdentity(from lookup: (String) -> KnownPerson?) -> APIMessage {
        guard sender?.identityRef != nil else { return self }
        var message = self
        message.sender = sender?.hydrated(from: lookup)
        return message
    }
}

extension APIPostComment {
    /// Les personnes du commentaire : son auteur et ceux des réponses servies avec lui.
    var people: [APIAuthor] { [author] + (repliesPreview?.items ?? []).map(\.author) }

    func hydratingIdentity(from lookup: (String) -> KnownPerson?) -> APIPostComment {
        guard people.contains(where: { $0.identityRef != nil }) else { return self }
        var comment = self
        comment.author = author.hydrated(from: lookup)
        if let preview = repliesPreview {
            comment.repliesPreview?.items = preview.items.map { $0.hydratingIdentity(from: lookup) }
        }
        return comment
    }
}

extension APIPost {
    /// Les personnes de la carte : son auteur, ceux de ses commentaires en aperçu et l'auteur de ce qu'elle republie.
    private var people: [APIAuthor] {
        [author] + (comments ?? []).map(\.author) + [repostOf?.author].compactMap { $0 }
    }

    var identityRefs: [IdentityRef] { people.compactMap(\.identityRef) }

    var servedIdentities: [KnownPerson] { people.compactMap(\.servedIdentity) }

    func hydratingIdentities(from lookup: (String) -> KnownPerson?) -> APIPost {
        guard !identityRefs.isEmpty else { return self }
        var post = self
        post.author = author.hydrated(from: lookup)
        post.comments = comments?.map { $0.hydratingIdentity(from: lookup) }
        if let repost = repostOf { post.repostOf?.author = repost.author.hydrated(from: lookup) }
        return post
    }
}

extension PaginatedAPIResponse {
    func replacing(data: T) -> PaginatedAPIResponse<T> {
        PaginatedAPIResponse(success: success, data: data, pagination: pagination, error: error, meta: meta)
    }
}

extension MessagesAPIResponse {
    func replacing(data: [APIMessage]) -> MessagesAPIResponse {
        MessagesAPIResponse(success: success, data: data, pagination: pagination, cursorPagination: cursorPagination,
                            hasNewer: hasNewer, meta: meta, validator: validator)
    }
}

// MARK: - Service

public protocol SurfaceIdentityHydrating: Sendable {
    /// Les messages servis, chaque auteur réduit complété. Lève `IdentityResolutionError` plutôt que de rendre un
    /// auteur réduit que le client ne connaît pas entièrement.
    func hydrate(_ messages: [APIMessage]) async throws -> [APIMessage]
    func hydrate(_ posts: [APIPost]) async throws -> [APIPost]
    func hydrate(_ comments: [APIPostComment]) async throws -> [APIPostComment]
}

public final class SurfaceIdentityHydrator: SurfaceIdentityHydrating {
    public static let shared = SurfaceIdentityHydrator(cache: .shared, resolver: .shared)

    private let cache: KnownPeopleCache
    private let resolver: IdentityRefResolver

    public init(cache: KnownPeopleCache, resolver: IdentityRefResolver) {
        self.cache = cache
        self.resolver = resolver
    }

    /// Un auteur de message n'apprend rien au cache ici : le nom servi peut être son nom LOCAL dans la conversation,
    /// alors que sa version est celle du compte.
    public func hydrate(_ messages: [APIMessage]) async throws -> [APIMessage] {
        let lookup = try await known(messages.compactMap { $0.sender?.identityRef }, learning: [])
        return messages.map { $0.hydratingIdentity(from: lookup) }
    }

    public func hydrate(_ posts: [APIPost]) async throws -> [APIPost] {
        let lookup = try await known(posts.flatMap(\.identityRefs), learning: posts.flatMap(\.servedIdentities))
        return posts.map { $0.hydratingIdentities(from: lookup) }
    }

    public func hydrate(_ comments: [APIPostComment]) async throws -> [APIPostComment] {
        let people = comments.flatMap(\.people)
        let lookup = try await known(people.compactMap(\.identityRef), learning: people.compactMap(\.servedIdentity))
        return comments.map { $0.hydratingIdentity(from: lookup) }
    }

    /// Les identités des personnes réduites, lues une fois après résolution : la page entière se complète depuis le
    /// même instantané. Une personne qu'aucune identité versionnée ne complète — réseau, budget, personne absente de
    /// la réponse — fait lever `IdentityResolutionError` : l'appelant relit la page entière.
    private func known(_ refs: [IdentityRef], learning served: [KnownPerson]) async throws -> (String) -> KnownPerson? {
        cache.remember(served)
        guard !refs.isEmpty else { return { _ in nil } }
        _ = await resolver.resolveAll(refs)
        var people: [String: KnownPerson] = [:]
        var unresolved: [String] = []
        for ref in refs where people[ref.id] == nil && !unresolved.contains(ref.id) {
            guard let person = cache.person(for: ref.id), person.identityVersion != nil else {
                unresolved.append(ref.id)
                continue
            }
            people[ref.id] = person
        }
        guard unresolved.isEmpty else { throw IdentityResolutionError(unresolvedIds: unresolved) }
        let snapshot = people
        return { snapshot[$0] }
    }
}

extension SurfaceIdentityHydrating {
    /// Lit une page en annonçant la capacité de sa surface, puis complète ses personnes. Quand elles ne se résolvent
    /// pas, relit la MÊME requête sans l'annoncer : la passerelle la sert entière, sans trou ni nom vide (#23296).
    public func read<Served>(
        _ capability: ClientCapability,
        isolation: isolated (any Actor)? = #isolation,
        fetching fetch: () async throws -> Served,
        hydrating hydrate: (Served) async throws -> Served
    ) async throws -> Served {
        let served = try await ClientCapabilities.announcing(capability) { try await fetch() }
        do {
            return try await hydrate(served)
        } catch is IdentityResolutionError {
            return try await hydrate(try await fetch())
        }
    }

    public func messages(
        isolation: isolated (any Actor)? = #isolation,
        _ fetch: () async throws -> MessagesAPIResponse
    ) async throws -> MessagesAPIResponse {
        try await read(.identityRefMessages, fetching: fetch) { $0.replacing(data: try await hydrate($0.data)) }
    }

    public func posts(
        isolation: isolated (any Actor)? = #isolation,
        _ fetch: () async throws -> PaginatedAPIResponse<[APIPost]>
    ) async throws -> PaginatedAPIResponse<[APIPost]> {
        try await read(.identityRefFeed, fetching: fetch) { $0.replacing(data: try await hydrate($0.data)) }
    }

    public func comments(
        isolation: isolated (any Actor)? = #isolation,
        _ fetch: () async throws -> PaginatedAPIResponse<[APIPostComment]>
    ) async throws -> PaginatedAPIResponse<[APIPostComment]> {
        try await read(.identityRefComments, fetching: fetch) { $0.replacing(data: try await hydrate($0.data)) }
    }
}
