import Foundation

// MARK: - Une personne réduite à son identifiant et à sa version (#23242)

/// Ce qu'une liste sert d'une personne au client qui annonce `identity-ref` : son identifiant et la version de son
/// identité. Le reste (pseudo, nom, avatar, contour) se lit dans `KnownPeopleCache`.
public struct IdentityRef: Hashable, Sendable {
    public let id: String
    public let identityVersion: String

    public init(id: String, identityVersion: String) {
        self.id = id
        self.identityVersion = identityVersion
    }
}

/// Le contour servi avec une identité — la forme `profileDecor` des personnes servies.
public struct PersonIdentityDecor: Codable, Hashable, Sendable {
    public let avatarRing: ServedProfileDecorItem?

    public init(avatarRing: ServedProfileDecorItem?) {
        self.avatarRing = avatarRing
    }
}

/// Une identité servie par `GET /api/v1/users/identities`.
public struct PersonIdentity: Codable, Hashable, Sendable {
    public let id: String
    public let username: String?
    public let displayName: String?
    public let avatar: String?
    public let profileDecor: PersonIdentityDecor?
    public let identityVersion: String?

    public init(id: String, username: String?, displayName: String?, avatar: String?,
                profileDecor: PersonIdentityDecor?, identityVersion: String?) {
        self.id = id
        self.username = username
        self.displayName = displayName
        self.avatar = avatar
        self.profileDecor = profileDecor
        self.identityVersion = identityVersion
    }

    /// Ce que le cache garde : une identité servie est complète, donc un contour absent est un contour retiré.
    public var knownPerson: KnownPerson {
        KnownPerson(id: id, name: displayName, username: username, avatarURL: avatar,
                    ring: profileDecor?.avatarRing, identityVersion: identityVersion)
    }
}

public struct PersonIdentitiesPayload: Codable, Sendable {
    public let people: [PersonIdentity]

    public init(people: [PersonIdentity]) {
        self.people = people
    }
}

// MARK: - Service

public protocol PersonIdentitiesProviding: Sendable {
    /// Les identités que le lecteur peut voir parmi `ids` ; une personne absente (inconnue, ou qui a bloqué le
    /// lecteur) n'est pas dans la réponse.
    func identities(ids: [String]) async throws -> [PersonIdentity]
}

public final class PersonIdentitiesService: PersonIdentitiesProviding, Sendable {
    public static let shared = PersonIdentitiesService()
    /// La borne de la passerelle (`MAX_IDENTITIES_PER_REQUEST`).
    public static let maxIdsPerRequest = 100

    private let api: APIClientProviding

    init(api: APIClientProviding = APIClient.shared) {
        self.api = api
    }

    public func identities(ids: [String]) async throws -> [PersonIdentity] {
        let response: APIResponse<PersonIdentitiesPayload> = try await api.request(
            UsersEndpoint.identities,
            queryItems: [URLQueryItem(name: "ids", value: ids.joined(separator: ","))]
        )
        return response.data.people
    }
}

// MARK: - Résolution par lot

/// Résout des personnes réduites : ne demande que les identités inconnues ou d'une autre version, par lots bornés,
/// une seule fois pour des demandes concurrentes, et range ce qu'il apprend dans le cache. Un échec réseau laisse
/// le cache tel quel : la surface continue de dessiner ce qu'elle connaissait.
public actor IdentityRefResolver {
    public static let shared = IdentityRefResolver(service: PersonIdentitiesService.shared, cache: KnownPeopleCache.shared)

    private let service: PersonIdentitiesProviding
    private let cache: KnownPeopleCache
    private var inFlight: [String: Task<Void, Never>] = [:]

    public init(service: PersonIdentitiesProviding, cache: KnownPeopleCache) {
        self.service = service
        self.cache = cache
    }

    public func resolve(_ refs: [IdentityRef]) async {
        let needed = cache.idsNeedingIdentity(refs)
        let pending = needed.compactMap { inFlight[$0] }
        let fresh = needed.filter { inFlight[$0] == nil }
        let batches = stride(from: 0, to: fresh.count, by: PersonIdentitiesService.maxIdsPerRequest).map {
            Array(fresh[$0 ..< min($0 + PersonIdentitiesService.maxIdsPerRequest, fresh.count)])
        }
        let started = batches.map { batch in (batch, Task { await self.fetch(batch) }) }
        for (batch, task) in started { batch.forEach { inFlight[$0] = task } }
        for (_, task) in started { await task.value }
        for (batch, _) in started { batch.forEach { inFlight[$0] = nil } }
        for task in pending { await task.value }
    }

    private func fetch(_ ids: [String]) async {
        guard let people = try? await service.identities(ids: ids) else { return }
        cache.remember(people.map(\.knownPerson))
    }
}
