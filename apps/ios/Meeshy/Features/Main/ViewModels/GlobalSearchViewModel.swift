import Foundation
import Combine
import MeeshySDK
import MeeshyUI

// MARK: - Search Tab

enum SearchTab: String, CaseIterable, Identifiable {
    case messages = "Messages"
    case posts = "Posts"
    case users = "Utilisateurs"
    case communities = "Communautés"

    var id: String { rawValue }

    var localizedName: String {
        switch self {
        case .messages: return String(localized: "tab.messages", defaultValue: "Messages")
        case .posts: return String(localized: "tab.posts", defaultValue: "Posts")
        case .users: return String(localized: "tab.users", defaultValue: "Utilisateurs")
        case .communities: return String(localized: "route.title.communities", defaultValue: "Communautés")
        }
    }

    var icon: String {
        switch self {
        case .messages: return "text.bubble.fill"
        case .posts: return "rectangle.stack.fill"
        case .users: return "person.2.fill"
        case .communities: return "person.3.fill"
        }
    }
}

// MARK: - Global Search Message Result

/// `content` est l'extrait à peindre — le texte servi, ou la transcription
/// qui a répondu (`mediaKind` dit alors de quel média). Un résultat VOILÉ
/// (#16957) ne porte aucun texte : le voile se pose à la construction, pas
/// seulement à la peinture, pour qu'aucune surface ne puisse l'oublier.
nonisolated struct GlobalSearchMessageResult: Identifiable, Sendable, Equatable {
    let id: String
    let conversationId: String
    let conversationName: String
    let conversationAvatar: String?
    let content: String
    let senderName: String
    let senderAvatar: String?
    let createdAt: Date
    let isVeiled: Bool
    let mediaKind: APIMessageSearchHit.MediaKind?

    init(
        id: String,
        conversationId: String,
        conversationName: String,
        conversationAvatar: String?,
        content: String,
        senderName: String,
        senderAvatar: String?,
        createdAt: Date,
        isVeiled: Bool = false,
        mediaKind: APIMessageSearchHit.MediaKind? = nil
    ) {
        self.id = id
        self.conversationId = conversationId
        self.conversationName = conversationName
        self.conversationAvatar = conversationAvatar
        self.content = isVeiled ? "" : content
        self.senderName = senderName
        self.senderAvatar = senderAvatar
        self.createdAt = createdAt
        self.isVeiled = isVeiled
        self.mediaKind = mediaKind
    }

    /// Le pictogramme du média dont la transcription a répondu (#16958).
    var mediaIcon: String? {
        switch mediaKind {
        case .audio: return "mic.fill"
        case .video: return "video.fill"
        case .image: return "photo.fill"
        case .document: return "doc.fill"
        case nil: return nil
        }
    }
}

// MARK: - Global Search User Result

struct GlobalSearchUserResult: Identifiable, Sendable {
    let id: String
    let username: String
    let displayName: String?
    let avatar: String?
    let isOnline: Bool
    /// Le contour équipé de la personne, la référence servie (#10946).
    var ring: ServedProfileDecorItem? = nil
}

// MARK: - Global Search Community Result

/// Une communauté trouvée (#24500). `isMember` : elle vient de MES
/// communautés — la seule source qui puisse nommer une communauté privée.
nonisolated struct GlobalSearchCommunityResult: Identifiable, Sendable, Equatable {
    let id: String
    let name: String
    let identifier: String
    let avatar: String?
    let isPrivate: Bool
    let memberCount: Int
    let isMember: Bool

    init(mine community: MeeshyCommunity) {
        id = community.id
        name = community.name
        identifier = community.identifier
        avatar = community.avatar
        isPrivate = community.isPrivate
        memberCount = community.memberCount
        isMember = true
    }

    init(served result: APICommunitySearchResult) {
        id = result.id
        name = result.name
        identifier = result.identifier
        avatar = result.avatar
        isPrivate = result.isPrivate
        memberCount = result.memberCount ?? 0
        isMember = false
    }

    static func matches(_ community: MeeshyCommunity, query: String) -> Bool {
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !needle.isEmpty else { return false }
        return [community.name, community.identifier].contains {
            $0.range(of: needle, options: [.caseInsensitive, .diacriticInsensitive]) != nil
        }
    }
}

// MARK: - Ce qu'un volet de recherche rend

/// Résultat d'un volet de recherche (posts, utilisateurs, messages) :
/// ses éléments ET la raison d'un échec réseau s'il y en a eu un.
///
/// Un `catch { return [] }` rend une panne INDISCERNABLE d'un vide légitime :
/// l'écran affiche « Aucun résultat » pendant que le réseau est tombé, et le
/// lecteur accuse sa requête. Le volet dit donc les deux — ce qu'il a pu
/// servir, et pourquoi il n'a pas pu servir plus.
///
/// `nonisolated` : le volet des messages traverse un `withTaskGroup`, dont les
/// tâches ne portent pas l'isolation de l'appelant. Sous
/// `SWIFT_DEFAULT_ACTOR_ISOLATION = MainActor`, un type déclaré sans ce
/// qualificatif serait isolé au MainActor jusqu'à son initialiseur mémoire.
nonisolated struct GlobalSearchLeg<Item: Sendable>: Sendable {
    let items: [Item]
    let failure: String?
    /// Le curseur de la page suivante, quand le serveur a encore à rendre.
    var nextCursor: String? = nil

    static func served(_ items: [Item]) -> GlobalSearchLeg<Item> {
        GlobalSearchLeg(items: items, failure: nil)
    }

    static func failed(_ reason: String) -> GlobalSearchLeg<Item> {
        GlobalSearchLeg(items: [], failure: reason)
    }

    /// Le volet en échec qui garde ce qu'il a pu servir sans le réseau (#24697).
    static func failed(_ reason: String, keeping items: [Item]) -> GlobalSearchLeg<Item> {
        GlobalSearchLeg(items: items, failure: reason)
    }
}

/// La jambe « personnes » et l'identifiant que la passerelle a servi pour
/// cette recherche (#10505) — `nil` quand elle n'en a pas servi.
nonisolated struct GlobalSearchPeopleLeg: Sendable {
    let leg: GlobalSearchLeg<GlobalSearchUserResult>
    let searchId: String?
}

// MARK: - ViewModel

@MainActor
final class GlobalSearchViewModel: ObservableObject {

    // MARK: - Published State

    @Published var searchText = ""
    @Published var selectedTab: SearchTab = .messages
    @Published var messageResults: [GlobalSearchMessageResult] = []
    @Published var postResults: [GlobalSearchPostResult] = []
    @Published var userResults: [GlobalSearchUserResult] = []
    @Published private(set) var communityResults: [GlobalSearchCommunityResult] = []
    @Published private(set) var loadState: LoadState = .idle
    @Published var recentSearches: [String] = []
    @Published var hasSearched = false
    /// The query that produced the current results. Result highlighting uses
    /// THIS, not the live `searchText`: while typing, the rows still show the
    /// previous (debounced) query's results, so highlighting them with the
    /// in-flight keystrokes both mismatched the rows and rebuilt every visible
    /// row's `AttributedString` (with a diacritic-insensitive search) on each
    /// keystroke. Stable here ⇒ the highlighted `Text` stays Equatable-equal and
    /// SwiftUI skips re-laying it out while the user types.
    @Published private(set) var resultsQuery = ""

    /// Motif de la dernière panne du volet RÉSEAU, `nil` quand le dernier
    /// aller-retour a abouti. Publié EN PLUS de `loadState` parce que les deux
    /// répondent à deux questions distinctes : `loadState` dit ce que l'écran
    /// doit rendre À LA PLACE de la liste, `remoteFailure` dit qu'une panne a
    /// eu lieu alors même que des résultats LOCAUX (FTS5, cache) restent
    /// affichables. Sans lui, une panne servie sur des résultats locaux se
    /// confondait avec un succès ; sans `loadState`, elle remplaçait une liste
    /// pleine par un écran d'erreur.
    @Published private(set) var remoteFailure: String?

    /// Dernière requête effectivement lancée — ce que « Réessayer » rejoue.
    /// `resultsQuery` ne convient pas : il n'est posé qu'en SORTIE de
    /// `performSearch`, donc il reste vide précisément quand la recherche a
    /// échoué avant de rien produire, et le bouton aurait été inerte.
    private var lastQuery = ""

    /// Backwards-compatibility shim — earlier consumers (and `GlobalSearchView`)
    /// read `isSearching` directly. Derived from `loadState` so existing call
    /// sites keep working without churn. Excludes `.cachedStale` so the spinner
    /// does NOT hide stale LRU results during background revalidation, per the
    /// non-negotiable "no spinner when cache has data" rule (CLAUDE.md).
    var isSearching: Bool { loadState == .loading }

    /// Une recherche tourne PAR-DESSUS des résultats déjà à l'écran. La vue
    /// rend alors un indicateur DISCRET en surimpression — jamais un spinner
    /// qui remplace la liste.
    var isRevalidating: Bool { loadState == .cachedStale }

    /// Y a-t-il quelque chose à l'écran, toutes familles confondues ? C'est
    /// cette question — et non « le cache LRU a-t-il répondu ? » — qui décide
    /// entre `.loading` (démarrage à froid, squelette légitime) et
    /// `.cachedStale` (revalidation discrète). Le cache LRU ne couvre que les
    /// messages : sur l'onglet Utilisateurs, chaque lettre repassait donc par
    /// `.loading` alors que la liste était pleine.
    private var hasDisplayedResults: Bool {
        !messageResults.isEmpty || !postResults.isEmpty || !userResults.isEmpty || !communityResults.isEmpty
    }

    // MARK: - Dependencies

    private let api: APIClientProviding
    private let userService: UserServiceProviding
    private let authManager: AuthManaging
    private let messageSearch: ConversationMessageSearchProviding
    private let postSearch: PostSearchProviding
    private let messageSocket: MessageSocketProviding
    private let socialSocket: SocialSocketProviding
    private let socialEvents: SocialEventsV2Reporting
    private let communities: GlobalSearchCommunitySource
    /// Le code des chats protégés (#26798), tapé ici par erreur : il ne cherche rien et ne se retient pas.
    private let isProtectedCode: @MainActor (String) -> Bool

    // MARK: - Private

    private var cancellables = Set<AnyCancellable>()
    private let recentSearchesKey = "globalSearch.recentSearches"
    private let maxRecentSearches = 10

    /// In-memory LRU cache for the last 5 unique non-empty queries' remote
    /// message results. Used to short-circuit a re-fetch when the user
    /// re-types a query that just ran (typical: tab switching, navigating
    /// back to results). The 5-entry bound keeps the surface tight; the
    /// persistent on-disk LRU described in the spec is deferred — the
    /// in-memory cache is the minimum viable cache-first promise.
    ///
    /// DEVIATION FROM SPEC §5.3 D:
    /// The spec calls for a persistent GRDB cache keyed by
    /// `sha256(query)[:16]` with a 5-entry LRU and a 2min `staleTTL`,
    /// routed through the `messages` cache store. This implementation uses
    /// an in-memory LRU only because `GlobalSearchMessageResult` references
    /// non-Codable domain types (cf. `ServiceModels.swift`) that would
    /// require a model refactor outside the Phase 3 scope. The TTL and
    /// 5-entry bound match the spec exactly so behaviour is equivalent
    /// within a single session; only cold-start persistence is missing.
    /// Tracked as a follow-up: make `GlobalSearchMessageResult` Codable,
    /// then route through the `messages` store with `search:msg:<sha256>`
    /// keys + LRU metadata.
    private var messageQueryCache: [(query: String, results: [GlobalSearchMessageResult], cachedAt: Date)] = []
    private static let messageQueryCacheCapacity = 5
    /// Mirrors the spec's `messages` policy `staleTTL` (2min). Beyond this
    /// the cached entry is evicted on access — we still re-fetch from the
    /// network rather than serving stale results indefinitely.
    private static let messageQueryCacheStaleTTL: TimeInterval = 120

    /// Tracks the in-flight debounced search so a fresh keystroke can cancel
    /// the previous round-trip before launching a new one. A `TaskSlot` is
    /// `Sendable`, so the non-isolated `deinit` can cancel a still-flying task.
    private let searchTask = TaskSlot()

    // MARK: - Init

    init(
        api: APIClientProviding = APIClient.shared,
        userService: UserServiceProviding = UserService.shared,
        authManager: AuthManaging = AuthManager.shared,
        searchService: MessageSearchService? = nil,
        messageSearch: ConversationMessageSearchProviding? = nil,
        postSearch: PostSearchProviding? = nil,
        messageSocket: MessageSocketProviding = MessageSocketManager.shared,
        socialSocket: SocialSocketProviding = SocialSocketManager.shared,
        socialEvents: SocialEventsV2Reporting? = nil,
        communities: GlobalSearchCommunitySource = .live,
        isProtectedCode: @escaping @MainActor (String) -> Bool = ProtectedChatsCode.isInUse
    ) {
        self.api = api
        self.userService = userService
        self.authManager = authManager
        self.postSearch = postSearch ?? PostSearchService(api: api)
        self.messageSearch = messageSearch ?? ConversationMessageSearchService(
            api: api,
            searchService: searchService ?? MessageSearchService(reader: DependencyContainer.shared.database.pool)
        )
        self.messageSocket = messageSocket
        self.socialSocket = socialSocket
        self.socialEvents = socialEvents ?? SocialEventsV2Reporter.shared
        self.communities = communities
        self.isProtectedCode = isProtectedCode
        loadRecentSearches()
        setupDebounce()
        setupSocketInvalidation()
    }

    nonisolated deinit {
        searchTask.cancel()
    }

    // MARK: - Socket-driven cache invalidation

    /// A conversation rename/avatar change (`conversation:updated`) or deletion
    /// (`conversation:deleted`/`closed`) can leave a cached message-search result
    /// showing a stale title or a dead row (the cached `conversationName` is what
    /// renders as the row title). The in-memory message-query cache is tiny
    /// (5 entries) so a coarse clear on any conversation mutation is cheap and
    /// correct — the next identical query simply re-fetches. `.receive(on:.main)`
    /// because the socket publishers emit off the main thread.
    private func setupSocketInvalidation() {
        messageSocket.conversationUpdated
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.invalidateMessageQueryCache() }
            .store(in: &cancellables)

        socialSocket.conversationDeleted
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.invalidateMessageQueryCache() }
            .store(in: &cancellables)
    }

    private func invalidateMessageQueryCache() {
        messageQueryCache.removeAll()
    }

    // MARK: - Debounced Search

    private func setupDebounce() {
        $searchText
            .removeDuplicates()
            .debounce(for: .milliseconds(300), scheduler: DispatchQueue.main)
            .sink { [weak self] query in
                guard let self else { return }
                let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
                if trimmed.count >= 2, !self.isProtectedCode(trimmed) {
                    // Cancel the previous in-flight search before launching
                    // a new one. Without this each keystroke spawned a
                    // detached Task that ran to completion (zombie network
                    // work and stale `messageResults` writes once the user
                    // had moved on).
                    self.searchTask.replace(with: Task { [weak self] in
                        await self?.performSearch(query: trimmed)
                    })
                } else {
                    self.searchTask.cancel()
                    self.clearResults()
                }
            }
            .store(in: &cancellables)
    }

    /// Le texte montré à l'utilisateur pour une panne de volet. On ne sert
    /// JAMAIS `error.localizedDescription` : un message d'URLSession en anglais
    /// dans une bannière française est pire qu'une phrase générique, et il
    /// nomme des détails de transport dont le lecteur n'a que faire.
    private static var remoteFailureMessage: String {
        String(localized: "common.error.generic")
    }

    // MARK: - Search

    func performSearch(query: String) async {
        guard !isProtectedCode(query) else { return clearResults() }
        hasSearched = true
        lastQuery = query

        // Un spinner ne remplace JAMAIS ce qui est déjà à l'écran. La frappe
        // relance une recherche toutes les 300 ms (debounce) : poser `.loading`
        // à chaque fois faisait clignoter la liste lettre après lettre.
        // `.loading` est donc réservé au démarrage à froid — ni cache LRU, ni
        // résultat affiché.
        let key = query.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
        let hasCachedHit = messageQueryCache.contains { entry in
            entry.query == key &&
            Date().timeIntervalSince(entry.cachedAt) < Self.messageQueryCacheStaleTTL
        }
        loadState = (hasCachedHit || hasDisplayedResults) ? .cachedStale : .loading

        let reader = authManager.currentUser
        async let postsTask = postSearch.searchPosts(query: query, reader: reader)
        async let usersTask = searchUsers(query: query)
        async let messagesTask = searchMessages(query: query)
        async let communitiesTask = searchCommunities(query: query)

        let (posts, users, msgs, found) = await (postsTask, usersTask, messagesTask, communitiesTask)

        // Bail out gracefully if the debounce-cancel kicked in mid-flight —
        // we don't want a stale Task overwriting the next query's results
        // or transitioning the load state away from the new query's
        // `.loading` / `.cachedStale`.
        guard !Task.isCancelled else { return }

        postResults = posts.items
        userResults = users.leg.items
        messageResults = msgs.items
        communityResults = found.items
        resultsQuery = query
        noteSearchSubmitted(query: query, peopleCount: users.leg.items.count, servedSearchId: users.searchId)

        let failure = posts.failure ?? users.leg.failure ?? msgs.failure ?? found.failure
        remoteFailure = failure

        if NetworkMonitor.shared.isOffline {
            loadState = .offline
        } else if let failure, !hasDisplayedResults {
            // Rien à montrer ET le réseau est tombé : l'écran dit la panne et
            // propose de réessayer, au lieu d'un « Aucun résultat » qui accuse
            // la requête. Avec des résultats servis, on reste `.loaded` — la
            // panne se dit en bannière discrète, sans effacer la liste.
            loadState = .error(failure)
        } else {
            loadState = .loaded
        }
    }

    /// Rejoue la dernière requête lancée. C'est ce que fait le bouton
    /// « Réessayer » des états hors-ligne et d'erreur — un contrôle qui
    /// n'aurait pas d'effet ne serait pas un contrôle.
    /// #10505 — une recherche de personnes : l'identifiant que la passerelle a
    /// SERVI avec la page (`meta.searchId`) relie la soumission au résultat
    /// touché. Elle n'ouvre que son propre scellé : sans identifiant servi
    /// (ancien serveur, recherche distante en panne), les événements partent
    /// sans — on n'en fabrique pas. Le texte ne part pas.
    private(set) var searchId: String?

    private func noteSearchSubmitted(query: String, peopleCount: Int, servedSearchId: String?) {
        searchId = servedSearchId
        guard let event = DiscoveryTelemetry.searchSubmitted(searchId: servedSearchId, query: query, peopleCount: peopleCount) else { return }
        socialEvents.emit(event)
    }

    func noteUserResultTapped(_ userId: String, position: Int) {
        socialEvents.emit(DiscoveryTelemetry.profileResultTapped(searchId: searchId, userId: userId, position: position))
    }

    func retryLastSearch() async {
        let trimmed = lastQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count >= 2 else { return }
        // Le réessai passe par LA tâche de recherche, comme une frappe : une
        // frappe qui suit l'annule, et lui ne peut plus revenir après elle pour
        // remettre les résultats de l'ancienne requête.
        let query = lastQuery
        let task = Task<Void, Never> { [weak self] in
            await self?.performSearch(query: query)
        }
        searchTask.replace(with: task)
        await task.value
    }

    // MARK: - Search Communities (#24500 : les miennes d'abord, puis les publiques)

    /// Mes communautés (privées comprises : j'en suis membre) se filtrent sur
    /// place ; la passerelle ne sert que des communautés PUBLIQUES. Une
    /// communauté servie que je connais déjà garde sa ligne locale.
    private func searchCommunities(query: String) async -> GlobalSearchLeg<GlobalSearchCommunityResult> {
        let mine = communities.mine()
            .filter { GlobalSearchCommunityResult.matches($0, query: query) }
            .map(GlobalSearchCommunityResult.init(mine:))
        do {
            let page = try await communities.service.search(query: query, offset: 0, limit: 20)
            let known = Set(mine.map(\.id))
            let served = page.data
                .filter { !known.contains($0.id) }
                .map(GlobalSearchCommunityResult.init(served:))
            return .served(mine + served)
        } catch {
            return .failed(Self.remoteFailureMessage, keeping: mine)
        }
    }

    // MARK: - Search Users (FTS5-first, network fallback)

    /// Returns the merged FTS5 + remote results. Pure — does NOT mutate
    /// `@Published` state. The caller (`performSearch`) gates the write on a
    /// `Task.isCancelled` check so a debounce-cancelled run can't overwrite
    /// the next query's results.
    private func searchUsers(query: String) async -> GlobalSearchPeopleLeg {
        let localResults = await searchLocalUsers(query: query)
        let remote = await fetchRemoteUserResults(query: query)
        return GlobalSearchPeopleLeg(
            leg: GlobalSearchLeg(
                items: mergeUniqueUserResults(local: localResults, remote: remote.leg.items),
                failure: remote.leg.failure
            ),
            searchId: remote.searchId
        )
    }

    private func searchLocalUsers(query: String) async -> [GlobalSearchUserResult] {
        let ids = (try? await SearchIndex.shared.searchUsers(query: query, limit: 50)) ?? []
        guard !ids.isEmpty else { return [] }

        // SWR: resolve each id via the per-key profile cache. We accept both
        // `.fresh` and `.stale` payloads — the remote leg of `searchUsers`
        // races us with fresh server-side hits anyway, so kicking a per-id
        // revalidate here would be wasted work. Misses (`.expired` /
        // `.empty`) are simply dropped — the row will arrive via the remote
        // results.
        var users: [MeeshyUser] = []
        for id in ids {
            let result = await CacheCoordinator.shared.profiles.load(for: id)
            switch result {
            case .fresh(let payload, _), .stale(let payload, _):
                if let cached = payload.first { users.append(cached) }
            case .expired, .empty:
                continue
            }
        }

        return users.map { user in
            GlobalSearchUserResult(
                id: user.id,
                username: user.username,
                displayName: user.displayName,
                avatar: user.avatar,
                isOnline: user.isOnline ?? false,
                ring: user.profileDecor?.avatarRing
            )
        }
    }

    private func fetchRemoteUserResults(query: String) async -> GlobalSearchPeopleLeg {
        do {
            let page = try await userService.searchPeople(query: query, limit: 20, offset: 0)
            let items = page.users.map { user in
                GlobalSearchUserResult(
                    id: user.id,
                    username: user.username,
                    displayName: user.displayName,
                    avatar: user.avatar,
                    isOnline: user.isOnline ?? false,
                    ring: user.avatarRing
                )
            }
            return GlobalSearchPeopleLeg(leg: .served(items), searchId: page.searchId)
        } catch {
            return GlobalSearchPeopleLeg(leg: .failed(Self.remoteFailureMessage), searchId: nil)
        }
    }

    private func mergeUniqueUserResults(
        local: [GlobalSearchUserResult],
        remote: [GlobalSearchUserResult]
    ) -> [GlobalSearchUserResult] {
        var seen = Set<String>()
        var merged: [GlobalSearchUserResult] = []
        // Remote first: it carries fresh online status; locals fill the gap.
        for result in remote + local {
            if seen.insert(result.id).inserted {
                merged.append(result)
            }
        }
        return merged
    }

    // MARK: - Search Messages (FTS5-first, network fallback)

    /// **Un message qui disparaît ne sort pas de sa conversation par la
    /// recherche** (#9619, loi de sortie #9572). Une vue unique, une flamme à
    /// durée ou après lecture — sur le message OU sur l'une de ses pièces —
    /// n'apparaît dans aucun résultat : la rangée le montrerait en clair, hors
    /// de toute couche sécurisée, et le seul fait qu'il RÉPONDE à la requête
    /// dirait déjà un mot de son texte. Les deux volets (index local, réseau)
    /// passent par ici, avant toute mise en cache.
    nonisolated static func appearsInSearch(_ message: MeeshyMessage) -> Bool {
        ConversationMessageSearchService.appearsInSearch(message)
    }

    /// Returns the merged FTS5 + remote results. Pure — does NOT mutate
    /// `@Published` state. See note on `searchUsers`.
    private func searchMessages(query: String) async -> GlobalSearchLeg<GlobalSearchMessageResult> {
        // FTS5 local results — instant, available offline
        let localResults = await messageSearch.localMessages(query: query, reader: authManager.currentUser)

        // Cache-first for the network leg: if the same query was fetched
        // within the staleTTL window we surface the cached merge immediately
        // and skip the round-trip. The FTS5 results are recomputed each
        // call (cheap, local) so they never go stale.
        if let cached = cachedRemoteResults(for: query) {
            return .served(ConversationMessageSearchService.merged(local: localResults, remote: cached))
        }

        // Network — merge fresh server-side hits
        let remote = await messageSearch.remoteMessages(query: query, reader: authManager.currentUser)
        // On ne met en cache QUE ce qui a abouti : mémoriser le vide d'une
        // panne sous la clé de la requête la ferait resservir pendant deux
        // minutes, réseau revenu ou non.
        if remote.failure == nil {
            cacheRemoteResults(remote.items, for: query)
        }
        return GlobalSearchLeg(
            items: ConversationMessageSearchService.merged(local: localResults, remote: remote.items),
            failure: remote.failure
        )
    }

    // MARK: - Message Query Cache (in-memory LRU, 5 entries)

    private func cachedRemoteResults(for query: String) -> [GlobalSearchMessageResult]? {
        let key = query.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
        guard let entry = messageQueryCache.first(where: { $0.query == key }) else { return nil }
        guard Date().timeIntervalSince(entry.cachedAt) < Self.messageQueryCacheStaleTTL else {
            messageQueryCache.removeAll { $0.query == key }
            return nil
        }
        return entry.results
    }

    private func cacheRemoteResults(_ results: [GlobalSearchMessageResult], for query: String) {
        let key = query.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
        guard !key.isEmpty else { return }
        messageQueryCache.removeAll { $0.query == key }
        messageQueryCache.append((query: key, results: results, cachedAt: Date()))
        while messageQueryCache.count > Self.messageQueryCacheCapacity {
            messageQueryCache.removeFirst()
        }
    }

    // MARK: - Clear Results

    private func clearResults() {
        messageResults = []
        postResults = []
        userResults = []
        communityResults = []
        resultsQuery = ""
        lastQuery = ""
        remoteFailure = nil
        hasSearched = false
        loadState = .idle
    }

    // MARK: - Recent Searches

    func addToRecentSearches(_ query: String) {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, !isProtectedCode(trimmed) else { return }

        recentSearches.removeAll { $0.lowercased() == trimmed.lowercased() }
        recentSearches.insert(trimmed, at: 0)

        if recentSearches.count > maxRecentSearches {
            recentSearches = Array(recentSearches.prefix(maxRecentSearches))
        }

        saveRecentSearches()
    }

    func removeRecentSearch(_ query: String) {
        recentSearches.removeAll { $0 == query }
        saveRecentSearches()
    }

    func clearRecentSearches() {
        recentSearches = []
        saveRecentSearches()
    }

    private func loadRecentSearches() {
        let kept = UserDefaults.standard.stringArray(forKey: recentSearchesKey) ?? []
        recentSearches = kept.filter { !isProtectedCode($0) }
        if recentSearches.count < kept.count { saveRecentSearches() }
    }

    private func saveRecentSearches() {
        UserDefaults.standard.set(recentSearches, forKey: recentSearchesKey)
    }

    // MARK: - Tab Result Counts

    var messageCount: Int { messageResults.count }
    var postCount: Int { postResults.count }
    var userCount: Int { userResults.count }
    var communityCount: Int { communityResults.count }

    var totalResultCount: Int { messageCount + postCount + userCount }
}
