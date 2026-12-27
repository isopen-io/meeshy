import Combine
import Foundation
import MeeshySDK

/// Ce que la recherche dans mes conversations a servi : pour quel compte, quelle famille, quelle requête.
nonisolated struct ConversationSourceKey: Hashable, Sendable {
    let owner: String
    let family: MeeshySpaceFilter
    let query: String

    /// Une famille listée sans frappe (Médias, Audios, Documents) : la seule forme qui se garde sur le disque.
    var isListing: Bool { query.isEmpty }

    var raw: String { owner + "|" + family.rawValue + "|" + query }
}

/// Où la recherche dans mes conversations relit ce qu'elle a déjà servi (#23119).
nonisolated protocol ConversationSourcePersisting: Sendable {
    @concurrent func load(_ key: ConversationSourceKey) async -> CacheResult<[ConversationSourceView.Item]>
    @concurrent func save(_ items: [ConversationSourceView.Item], for key: ConversationSourceKey) async
    /// À la déconnexion : rien de ce que le compte sortant a cherché ne reste.
    @concurrent func purge() async
}

/// **Le cache de la recherche dans mes conversations** (#23119) : une mémoire bornée pour les recherches tapées, le
/// disque (GRDB, chiffré, par compte) pour les familles listées sans frappe — une recherche par lettre tapée
/// remplirait le disque de préfixes que personne ne rouvre.
actor ConversationSourceStore: ConversationSourcePersisting {
    static let shared = ConversationSourceStore(persisted: ConversationSourceDisk())

    private let persisted: any ConversationSourcePersisting
    private let memoryLimit: Int
    private var memory: [ConversationSourceKey: (items: [ConversationSourceView.Item], at: Date)] = [:]
    private var order: [ConversationSourceKey] = []

    init(persisted: any ConversationSourcePersisting, memoryLimit: Int = 24) {
        self.persisted = persisted
        self.memoryLimit = memoryLimit
    }

    func load(_ key: ConversationSourceKey) async -> CacheResult<[ConversationSourceView.Item]> {
        if let hit = memory[key] {
            let age = Date().timeIntervalSince(hit.at)
            return age < (ConversationSourceDisk.policy.staleTTL ?? 0) ? .fresh(hit.items, age: age) : .stale(hit.items, age: age)
        }
        return key.isListing ? await persisted.load(key) : .empty
    }

    func save(_ items: [ConversationSourceView.Item], for key: ConversationSourceKey) async {
        memory[key] = (items, Date())
        order.removeAll { $0 == key }
        order.append(key)
        while order.count > memoryLimit { memory[order.removeFirst()] = nil }
        if key.isListing { await persisted.save(items, for: key) }
    }

    func purge() async {
        memory = [:]
        order = []
        await persisted.purge()
    }
}

/// Le disque de la recherche : le magasin GRDB commun, chiffré — ces lignes disent qui m'a envoyé quoi, et où.
nonisolated struct ConversationSourceDisk: ConversationSourcePersisting {
    static let policy = CachePolicy(ttl: .days(30), staleTTL: .minutes(2), maxItemCount: 200, storageLocation: .grdb)
    private static let store = GRDBCacheStore<String, ConversationSourceView.Item>(
        policy: policy, db: AppDatabase.shared.databaseWriter, namespace: "srcconv", encrypted: true)

    @concurrent func load(_ key: ConversationSourceKey) async -> CacheResult<[ConversationSourceView.Item]> {
        await Self.store.load(for: key.raw)
    }

    @concurrent func save(_ items: [ConversationSourceView.Item], for key: ConversationSourceKey) async {
        await bestEffort("conversationSourceDisk.store.save", category: .cache) { try await Self.store.save(items, for: key.raw) }
    }

    @concurrent func purge() async {
        await Self.store.invalidateAll()
    }
}

/// **Ce que la recherche a servi, lisible SANS attendre** (#23181) : le magasin est un acteur, donc une vue qui
/// remonte peignait un bloc vide puis un squelette avant de le relire. Cette mémoire du fil principal, bornée et par
/// compte, sert la dernière liste dès le premier rendu ; elle se vide à la déconnexion.
@MainActor
final class ConversationSourceMemo {
    nonisolated deinit {}
    static let shared = ConversationSourceMemo()

    private var entries: [ConversationSourceKey: [ConversationSourceView.Item]] = [:]
    private var order: [ConversationSourceKey] = []
    private let limit: Int

    init(limit: Int = 24) {
        self.limit = limit
    }

    func items(for key: ConversationSourceKey) -> [ConversationSourceView.Item]? {
        entries[key]
    }

    func keep(_ items: [ConversationSourceView.Item], for key: ConversationSourceKey) {
        entries[key] = items
        order.removeAll { $0 == key }
        order.append(key)
        while order.count > limit { entries[order.removeFirst()] = nil }
    }

    func purge() {
        entries = [:]
        order = []
    }
}

/// **La recherche dans mes conversations, cache d'abord** (#23119) : ce qui a été servi pour la même famille et la
/// même requête se peint tout de suite, sans squelette ; un cache frais ne relit pas la passerelle ; un cache vieilli
/// se relit en silence ; hors ligne, ce qui est servi reste. Une réponse ne s'écrit que pour la requête encore
/// demandée.
///
/// Rien d'une conversation verrouillée ne se montre (#26286), d'où que la ligne vienne : réseau, disque ou mémoire. Le
/// serveur ne connaît pas les verrous de l'appareil : quand il en sert, on tourne les pages jusqu'à remplir la liste.
@MainActor
final class ConversationSourceModel: ObservableObject {
    nonisolated deinit {}
    typealias Item = ConversationSourceView.Item
    typealias Fetch = @concurrent @Sendable ([URLQueryItem]) async throws -> [Item]
    typealias FetchPage = @concurrent @Sendable ([URLQueryItem]) async throws -> ServedPage

    nonisolated struct ServedPage: Sendable {
        let items: [Item]
        /// Le curseur de la page suivante ; `nil` à la dernière.
        let next: String?
    }

    /// Au-delà, on s'arrête : une recherche ne lit pas mille pages.
    static let mostPages = 20

    @Published private(set) var phase: SourcesPhase<Item> = .loaded([])
    /// Ce qui a été servi ; `phase` en est la part que les verrous laissent voir.
    private var held: SourcesPhase<Item> = .loaded([]) { didSet { expose() } }
    private var last: (query: String, family: MeeshySpaceFilter)?
    /// Une réponse demandée sous d'autres verrous ne s'écrit pas.
    private var lockChanges = 0
    private var lockWatch: AnyCancellable?
    private var servedKey: String?
    private var requestedKey: String?
    private let fetchPage: FetchPage
    private let locks: () -> ConversationContentLocks
    private let store: any ConversationSourcePersisting
    private let owner: () -> String?
    private let memo: ConversationSourceMemo?

    init(fetchPage: @escaping FetchPage = { items in
            let response: PaginatedAPIResponse<ConversationSourceView.Page> = try await APIClient.shared.request(
                AttachmentsEndpoint.search, queryItems: items)
            return ServedPage(items: response.data.attachments,
                              next: response.pagination?.hasMore == true ? response.pagination?.nextCursor : nil)
         },
         store: any ConversationSourcePersisting = ConversationSourceStore.shared,
         owner: @escaping () -> String? = { AuthManager.shared.currentUser?.id },
         memo: ConversationSourceMemo? = nil,
         locks: @escaping () -> ConversationContentLocks = { ConversationLockManager.shared.contentLocks },
         notificationCenter: NotificationCenter = .default) {
        self.fetchPage = fetchPage
        self.store = store
        self.owner = owner
        self.memo = memo
        self.locks = locks
        lockWatch = notificationCenter.publisher(for: .conversationContentLocksDidChange)
            .sink { [weak self] _ in self?.locksChanged() }
    }

    /// Une source d'une seule page.
    convenience init(fetch: @escaping Fetch, store: any ConversationSourcePersisting, owner: @escaping () -> String?,
                     memo: ConversationSourceMemo? = nil) {
        self.init(fetchPage: { ServedPage(items: try await fetch($0), next: nil) }, store: store, owner: owner, memo: memo)
    }

    /// Le modèle d'une vue qui (re)monte (#23181) : la dernière liste de la famille se sert AVANT le premier rendu ;
    /// sans elle, le squelette — jamais « Rien de ce genre » le temps d'une lecture.
    static func primed(family: MeeshySpaceFilter,
                       store: any ConversationSourcePersisting = ConversationSourceStore.shared,
                       owner: @escaping () -> String? = { AuthManager.shared.currentUser?.id },
                       memo: ConversationSourceMemo = .shared,
                       locks: @escaping () -> ConversationContentLocks = { ConversationLockManager.shared.contentLocks }) -> ConversationSourceModel {
        let model = ConversationSourceModel(store: store, owner: owner, memo: memo, locks: locks)
        guard ConversationSourceQuery.searches(query: "", family: family) else { return model }
        let key = owner().flatMap { $0.isEmpty ? nil : ConversationSourceKey(owner: $0, family: family, query: "") }
        if let key, let kept = memo.items(for: key) {
            model.held = .loaded(kept)
            model.servedKey = family.rawValue + "|"
        } else {
            model.held = .initial
        }
        return model
    }

    /// Une liste que les verrous vident n'a pas encore répondu : le squelette attend la relecture, jamais « Rien de ce genre ».
    private func expose() {
        guard case .loaded(let items) = held, !items.isEmpty else { return phase = held }
        let current = locks()
        let visible = items.filter { !current.hides($0.conversationId) }
        phase = visible.isEmpty ? .initial : .loaded(visible)
    }

    /// Ce qu'on vient de verrouiller part tout de suite ; la passerelle se relit ensuite.
    private func locksChanged() {
        lockChanges += 1
        expose()
        guard let last else { return }
        Task { await search(query: last.query, family: last.family, debounced: false, rereads: true) }
    }

    /// Le verrou se relit au toucher : ce qu'on emporte sort de l'écran.
    func mayTake(_ item: Item) -> Bool { !locks().hides(item.conversationId) }

    /// La liste montrée répond à CETTE recherche : la seule qui permette de dire qu'elle n'a rien trouvé.
    func answers(query: String, family: MeeshySpaceFilter) -> Bool {
        guard case .loaded = phase else { return false }
        return servedKey == family.rawValue + "|" + query.trimmingCharacters(in: .whitespaces)
    }

    /// `rereads` : même un cache frais ne dispense pas de la passerelle.
    func search(query: String, family: MeeshySpaceFilter, debounced: Bool, rereads: Bool = false) async {
        let needle = query.trimmingCharacters(in: .whitespaces)
        let key = family.rawValue + "|" + needle
        requestedKey = key
        last = (query, family)
        guard ConversationSourceQuery.searches(query: query, family: family) else { held = .loaded([]); servedKey = nil; return }
        // Verrous pas encore lus : rien ne se montre ni ne se conclut ; leur lecture relance la recherche.
        guard locks().isKnown else { held = .initial; return }
        let sameFamily = servedKey?.hasPrefix(family.rawValue + "|") ?? false
        let cacheKey = owner().flatMap { $0.isEmpty ? nil : ConversationSourceKey(owner: $0, family: family, query: needle) }
        if phase.items.isEmpty || !sameFamily {
            if let cacheKey, let kept = memo?.items(for: cacheKey) {
                held = .loaded(kept)
                servedKey = key
            } else {
                held = .initial
            }
        }
        if let cacheKey, await serveCache(cacheKey, answering: key) == .fresh, !rereads { return }
        if debounced, !(await cancellableSleep(for: .milliseconds(300))) { return }
        await revalidate(query: query, family: family, key: key, cacheKey: cacheKey)
    }

    private enum Served { case fresh, other }

    private func serveCache(_ cacheKey: ConversationSourceKey, answering key: String) async -> Served {
        let cached = await store.load(cacheKey)
        guard !Task.isCancelled, requestedKey == key else { return .other }
        switch cached {
        case .fresh(let items, _) where !items.isEmpty:
            held = .loaded(items)
            servedKey = key
            memo?.keep(items, for: cacheKey)
            // Un verrou posé depuis en cache une part : la suite se demande à la passerelle.
            return phase.items.count == items.count ? .fresh : .other
        case .stale(let items, _) where !items.isEmpty:
            held = .loaded(items)
            servedKey = key
            memo?.keep(items, for: cacheKey)
            return .other
        case .fresh, .stale, .expired, .empty:
            return .other
        }
    }

    private func revalidate(query: String, family: MeeshySpaceFilter, key: String, cacheKey: ConversationSourceKey?) async {
        let items = ConversationSourceQuery.items(query: query, family: family)
        let change = lockChanges
        guard let next = await SourcesFetch.outcome(previous: phase, keepsServed: servedKey == key, { try await openItems(items) }),
              requestedKey == key, change == lockChanges else { return }
        held = next
        guard case .loaded(let served) = next else { return }
        servedKey = key
        guard let cacheKey else { return }
        memo?.keep(served, for: cacheKey)
        await store.save(served, for: cacheKey)
    }

    private struct TooManyPages: Error {}

    /// Une page de la passerelle, sans ce qui est verrouillé ; s'il en manque, les suivantes, jusqu'à une liste pleine ou
    /// la dernière page. Ce qui a déjà été trouvé reste si une page suivante échoue ; rien trouvé n'est pas « rien ».
    private func openItems(_ query: [URLQueryItem]) async throws -> [Item] {
        let current = locks()
        let first = try await fetchPage(query)
        var open = first.items.filter { !current.hides($0.conversationId) }
        guard open.count < first.items.count else { return open }
        var next = first.next
        var asked = 1
        while let cursor = next, open.count < ConversationSourceQuery.limit {
            guard asked < Self.mostPages else {
                if open.isEmpty { throw TooManyPages() }
                break
            }
            do {
                try Task.checkCancellation()
                let page = try await fetchPage(query + [URLQueryItem(name: "cursor", value: cursor)])
                open += page.items.filter { !current.hides($0.conversationId) }
                next = page.next
                asked += 1
            } catch {
                if open.isEmpty || Task.isCancelled { throw error }
                break
            }
        }
        return open
    }
}
