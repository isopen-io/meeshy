import Foundation

// MARK: - Une ligne de liste dont les personnes sont réduites (#23276)

/// `GET /conversations` servi à un client `identity-ref` réduit une personne à `{ id, identityVersion }` (#23242) :
/// le compte de chaque participant et l'auteur du dernier message. Ces extensions disent qui est réduit et le
/// complètent depuis ce que le client sait, AVANT `toConversation` : aucune surface en aval n'a à le savoir.
extension APIConversationUser {
    /// Le compte que la personne désigne : `userId` pour un auteur (une ligne de participation), `id` sinon.
    var accountId: String { resolvedUserId ?? id }

    /// Réduite : une version servie, et ni pseudo, ni nom, ni avatar, ni contour.
    var isIdentityRef: Bool {
        identityVersion != nil && username == nil && displayName == nil && avatar == nil && profileDecor == nil
    }

    var identityRef: IdentityRef? {
        guard isIdentityRef, let identityVersion, !accountId.isEmpty else { return nil }
        return IdentityRef(id: accountId, identityVersion: identityVersion)
    }

    /// La personne complétée par ce que le client sait d'elle ; inchangée si elle n'est pas réduite ou inconnue.
    func hydrated(from lookup: (String) -> KnownPerson?) -> APIConversationUser {
        guard isIdentityRef, let known = lookup(accountId) else { return self }
        var person = self
        person.username = known.username
        person.displayName = known.name
        person.avatar = known.avatarURL
        person.profileDecor = known.ring.map { ServedProfileDecor(avatarRing: $0) }
        return person
    }
}

extension APIParticipant {
    /// Contrat de lecture de la liste réduite : un `displayName` ou un `avatar` ABSENT au niveau du participant vaut
    /// celui du compte, et le contour du participant est celui de son compte. Un nom LOCAL servi reste le sien.
    func hydrated(from lookup: (String) -> KnownPerson?) -> APIParticipant {
        guard let account = user, account.isIdentityRef else { return self }
        let filled = account.hydrated(from: lookup)
        guard !filled.isIdentityRef else { return self }
        var participant = self
        participant.user = filled
        participant.displayName = displayName ?? filled.displayName
        participant.avatar = avatar ?? filled.avatar
        participant.profileDecor = profileDecor ?? filled.profileDecor
        return participant
    }

    /// L'identité COMPLÈTE d'un compte servi entier avec sa version : ce que le cache doit apprendre de la charge.
    var servedAccountIdentity: KnownPerson? {
        guard let account = user, let version = account.identityVersion, !account.isIdentityRef else { return nil }
        return KnownPerson(id: account.id, name: account.displayName, username: account.username,
                           avatarURL: account.avatar, ring: profileDecor?.avatarRing, identityVersion: version)
    }
}

extension APIConversation {
    /// Les personnes réduites de la ligne, une fois chacune.
    var identityRefs: [IdentityRef] {
        let refs = (participants ?? []).compactMap { $0.user?.identityRef } + [lastMessage?.sender?.identityRef].compactMap { $0 }
        var seen = Set<String>()
        return refs.filter { seen.insert($0.id).inserted }
    }

    func hydratingIdentities(from lookup: (String) -> KnownPerson?) -> APIConversation {
        guard !identityRefs.isEmpty else { return self }
        var conversation = self
        conversation.participants = participants?.map { $0.hydrated(from: lookup) }
        conversation.lastMessage?.sender = lastMessage?.sender?.hydrated(from: lookup)
        return conversation
    }
}

// MARK: - Service

/// Une réponse réduite qu'on ne sait pas compléter : la passerelle d'identités n'a pas répondu (réseau, budget) et
/// le client ne connaît pas entièrement une personne citée. L'appelant la traite comme un échec réseau : il garde
/// sa liste en cache plutôt que d'y écrire un nom ou un avatar vide.
public struct IdentityResolutionError: Error, Sendable {
    public let unresolvedIds: [String]
}

public protocol ConversationIdentityHydrating: Sendable {
    /// Les conversations servies, chaque personne réduite complétée. Lève `IdentityResolutionError` plutôt que de
    /// rendre une personne réduite que le client ne connaît pas entièrement.
    func hydrate(_ conversations: [APIConversation]) async throws -> [APIConversation]
}

public final class ConversationIdentityHydrator: ConversationIdentityHydrating {
    public static let shared = ConversationIdentityHydrator(cache: .shared, resolver: .shared)

    private let cache: KnownPeopleCache
    private let resolver: IdentityRefResolver

    public init(cache: KnownPeopleCache, resolver: IdentityRefResolver) {
        self.cache = cache
        self.resolver = resolver
    }

    public func hydrate(_ conversations: [APIConversation]) async throws -> [APIConversation] {
        cache.remember(conversations.flatMap { ($0.participants ?? []).compactMap(\.servedAccountIdentity) })
        let refs = conversations.flatMap(\.identityRefs)
        guard !refs.isEmpty else { return conversations }
        if await !resolver.resolveAll(refs) {
            let unresolved = refs.filter { cache.person(for: $0.id)?.identityVersion == nil }.map(\.id)
            guard unresolved.isEmpty else { throw IdentityResolutionError(unresolvedIds: unresolved) }
        }
        return conversations.map { $0.hydratingIdentities(from: cache.person(for:)) }
    }
}

extension ConversationIdentityHydrating {
    /// Lit la route puis complète ses personnes. Quand elles ne se résolvent pas (budget d'identités épuisé ou
    /// indisponible, réseau), relit la MÊME requête sans annoncer `identity-ref` : la passerelle la sert entière, et
    /// la liste n'a ni trou ni nom vide (#23296).
    public func hydrate<Served>(
        isolation: isolated (any Actor)? = #isolation,
        fetching fetch: () async throws -> Served,
        conversations: (Served) -> [APIConversation]
    ) async throws -> (served: Served, conversations: [APIConversation]) {
        let served = try await fetch()
        do {
            return (served, try await hydrate(conversations(served)))
        } catch is IdentityResolutionError {
            let full = try await ClientCapabilities.withholding(.identityRef) { try await fetch() }
            return (full, try await hydrate(conversations(full)))
        }
    }

    /// Une page lue puis complétée ; relue entière si ses personnes ne se résolvent pas.
    public func hydrate(
        isolation: isolated (any Actor)? = #isolation,
        _ page: @autoclosure () async throws -> OffsetPaginatedAPIResponse<[APIConversation]>
    ) async throws -> OffsetPaginatedAPIResponse<[APIConversation]> {
        let (served, data) = try await hydrate(fetching: page, conversations: \.data)
        return OffsetPaginatedAPIResponse(success: served.success, data: data, pagination: served.pagination,
                                          error: served.error, meta: served.meta)
    }
}
