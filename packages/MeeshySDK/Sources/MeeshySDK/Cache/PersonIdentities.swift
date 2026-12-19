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
    /// Le refus du budget anti-balayage de la route (#23280) : 5 000 identifiants distincts par compte et par jour.
    /// Il ne se rejoue pas (`APIRetryPolicy.neverReplayed429Codes`) : son `Retry-After` se compte en heures.
    public static let budgetRefusalCode = "IDENTITY_LOOKUP_BUDGET_EXCEEDED"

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

/// Ce qui complète, en tâche de fond, une personne qu'une surface ne connaît que par son identifiant (#23243).
public protocol PersonIdentityResolving: Sendable {
    /// Demande les identités que le cache n'a jamais vues, regroupées en une requête pour les appels proches ;
    /// rend `true` si au moins une personne demandée par CET appel est désormais connue.
    func resolveUnknown(_ ids: [String]) async -> Bool
}

/// Résout des personnes réduites : ne demande que les identités inconnues ou d'une autre version, par lots bornés,
/// une seule fois pour des demandes concurrentes, et range ce qu'il apprend dans le cache. Un échec réseau laisse
/// le cache tel quel : la surface continue de dessiner ce qu'elle connaissait.
public actor IdentityRefResolver: PersonIdentityResolving {
    public static let shared = IdentityRefResolver(service: PersonIdentitiesService.shared, cache: KnownPeopleCache.shared)

    /// Le temps pendant lequel les surfaces qui apparaissent ensemble (une liste qui se dessine) regroupent leurs
    /// identifiants inconnus en une seule requête.
    public static let defaultGatherDelay: Duration = .milliseconds(80)

    private let service: PersonIdentitiesProviding
    private let cache: KnownPeopleCache
    private let gatherDelay: Duration
    private var inFlight: [String: Task<Bool, Never>] = [:]
    private var gathered: [String] = []
    private var gathering: Task<Void, Never>?
    /// Les identifiants déjà demandés pour une surface et répondus : une personne que la passerelle ne sert pas
    /// (inconnue, ou qui a bloqué le lecteur) n'use pas le budget de la route à chaque apparition.
    private var settled: Set<String> = []

    public init(service: PersonIdentitiesProviding, cache: KnownPeopleCache,
                gatherDelay: Duration = IdentityRefResolver.defaultGatherDelay) {
        self.service = service
        self.cache = cache
        self.gatherDelay = gatherDelay
    }

    public func resolveUnknown(_ ids: [String]) async -> Bool {
        let wanted = Array(Set(ids.filter { !$0.isEmpty && !settled.contains($0) && cache.person(for: $0) == nil }))
        guard !wanted.isEmpty else { return false }
        let pending = wanted.compactMap { inFlight[$0] }
        for id in wanted where inFlight[id] == nil && !gathered.contains(id) { gathered.append(id) }
        if wanted.contains(where: { inFlight[$0] == nil }) {
            let gather = gathering ?? startGathering()
            await gather.value
        }
        for task in pending { _ = await task.value }
        return wanted.contains { cache.person(for: $0) != nil }
    }

    /// Oublie les identifiants déjà répondus : un autre compte peut voir qui le précédent ne voyait pas.
    public func forgetAnswers() {
        settled.removeAll()
    }

    private func startGathering() -> Task<Void, Never> {
        let task = Task {
            do { try await Task.sleep(for: self.gatherDelay) } catch {}
            await self.flushGathered()
        }
        gathering = task
        return task
    }

    private func flushGathered() async {
        let ids = gathered.filter { inFlight[$0] == nil }
        gathered = []
        gathering = nil
        let batches = stride(from: 0, to: ids.count, by: PersonIdentitiesService.maxIdsPerRequest).map {
            Array(ids[$0 ..< min($0 + PersonIdentitiesService.maxIdsPerRequest, ids.count)])
        }
        let started = batches.map { batch in (batch, Task { await self.fetch(batch) }) }
        for (batch, task) in started { batch.forEach { inFlight[$0] = task } }
        for (batch, task) in started {
            if await task.value { settled.formUnion(batch) }
            batch.forEach { inFlight[$0] = nil }
        }
    }

    public func resolve(_ refs: [IdentityRef]) async {
        _ = await resolveAll(refs)
    }

    /// Comme `resolve`, en disant si chaque lot attendu a reçu sa réponse : `false` quand un lot a échoué (réseau,
    /// budget de la route), ce qui laisse le cache tel quel pour les identifiants de ce lot.
    public func resolveAll(_ refs: [IdentityRef]) async -> Bool {
        let needed = cache.idsNeedingIdentity(refs)
        let pending = needed.compactMap { inFlight[$0] }
        let fresh = needed.filter { inFlight[$0] == nil }
        let batches = stride(from: 0, to: fresh.count, by: PersonIdentitiesService.maxIdsPerRequest).map {
            Array(fresh[$0 ..< min($0 + PersonIdentitiesService.maxIdsPerRequest, fresh.count)])
        }
        let started = batches.map { batch in (batch, Task { await self.fetch(batch) }) }
        for (batch, task) in started { batch.forEach { inFlight[$0] = task } }
        var answered = true
        for (_, task) in started { answered = await task.value && answered }
        for (batch, _) in started { batch.forEach { inFlight[$0] = nil } }
        for task in pending { answered = await task.value && answered }
        return answered
    }

    private func fetch(_ ids: [String]) async -> Bool {
        guard let people = try? await service.identities(ids: ids) else { return false }
        cache.remember(people.map(\.knownPerson))
        return true
    }
}

// MARK: - Relecture pour les lignes de liste (#23310)

extension IdentityRefResolver: KnownIdentityRefreshing {
    public func refreshed(_ ref: IdentityRef) async -> KnownPerson? {
        _ = await resolveAll([ref])
        guard let person = cache.person(for: ref.id), person.identityVersion == ref.identityVersion else { return nil }
        return person
    }

    public func revalidated(_ ids: [String]) async -> [KnownPerson] {
        var seen = Set<String>()
        let unique = ids.filter { !$0.isEmpty && seen.insert($0).inserted }
        let batches = stride(from: 0, to: unique.count, by: PersonIdentitiesService.maxIdsPerRequest).map {
            Array(unique[$0 ..< min($0 + PersonIdentitiesService.maxIdsPerRequest, unique.count)])
        }
        var served: [KnownPerson] = []
        for batch in batches {
            guard let people = try? await service.identities(ids: batch) else { continue }
            let known = people.map(\.knownPerson)
            cache.remember(known)
            served += known
        }
        return served
    }
}
