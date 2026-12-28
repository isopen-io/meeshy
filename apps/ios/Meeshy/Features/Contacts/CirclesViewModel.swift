import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

/// « Mes cercles » (#13938) : mes liens par niveau, ce qui manque pour monter, mes demandes de montée.
///
/// - **Cache d'abord** : la liste se peint depuis le disque, jamais un spinner sur un cache non vide ; le squelette
///   n'existe que sur cache vide.
/// - **Optimiste** : une demande de montée s'applique localement AVANT le réseau (instantané -> local -> file durable
///   -> retour arrière si la file renonce).
/// - **Le client ne décide pas** : la loi de demande (`RelationRequestRule`) sert à ne pas PROPOSER ce que le serveur
///   refusera ; il reste l'autorité (409 `RELATION_PHASE_SKIP|COOLDOWN|NOT_ELIGIBLE`).
@MainActor
final class CirclesViewModel: ObservableObject {

    static let cacheKey = "relations:links"

    /// Les niveaux qu'on liste, du plus proche au plus lointain. Public et Communauté ne sont pas des liens : ils
    /// ne se listent pas.
    static let displayedLevels: [RelationLevel] = [.blood, .close, .friend, .acquaintance]

    struct Row: Identifiable, Equatable {
        let link: RelationLink
        let person: CirclePerson?
        var id: String { link.userId }
    }

    struct Section: Identifiable, Equatable {
        let level: RelationLevel
        let rows: [Row]
        var id: RelationLevel { level }
    }

    @Published private(set) var links: [RelationLink] = []
    @Published private(set) var people: [String: CirclePerson] = [:]
    /// Les noms des niveaux : la table servie, gardée en cache, avec repli sur le catalogue local (#18685).
    @Published private(set) var levelTitles: CircleLevelTitles
    @Published private(set) var loadState: LoadState = .idle
    @Published private(set) var incomingRaises: [FriendRequest] = []
    @Published private(set) var outgoingRaises: [FriendRequest] = []
    @Published private(set) var pendingTargets: [String: RelationLevel] = [:]
    @Published var ritualTarget: CircleRitualTarget?
    @Published var notice: String?

    private let relations: RelationsProviding
    private let friendService: FriendServiceProviding
    private let peopleResolver: CirclePeopleResolving
    private let offlineQueue: OfflineQueueing
    private let networkMonitor: any NetworkMonitorProviding
    private let languageCode: String
    private let configCache: RelationsConfigCaching
    private let now: () -> Date
    private let linksStore: @concurrent @Sendable () async -> GRDBCacheStore<String, RelationLink>
    private var revalidationTask: Task<Void, Never>?
    /// Les demandes en attente de personnes hors de mes cercles : une montée peut les y faire entrer.
    private var requestsOutsideCircles: [FriendRequest] = []
    /// Chaque réponse et chaque retrait locaux : une lecture partie avant ne les défait pas.
    private var raiseEdits = 0
    private var levelSubscription: AnyCancellable?
    private var gestureSubscription: AnyCancellable?
    /// « Mes proches » (#19524) : ce que l'écran vient de servir part au widget et au raccourci Talkie.
    private let publishClosePeople: @MainActor ([RelationLink], [String: CirclePerson]) -> Void

    /// Les singletons de production sont injectés par `init()` (`CirclesLive.swift`) : un ViewModel ne nomme pas
    /// `.shared`, et chaque dépendance se remplace par un double de test.
    init(
        relations: RelationsProviding,
        friendService: FriendServiceProviding,
        people: CirclePeopleResolving,
        offlineQueue: OfflineQueueing,
        networkMonitor: any NetworkMonitorProviding,
        languageCode: String = CirclesViewModel.interfaceLanguageCode,
        configCache: RelationsConfigCaching = RelationsConfigMemoryCache(),
        now: @escaping () -> Date = { Date() },
        linksStore: @escaping @concurrent @Sendable () async -> GRDBCacheStore<String, RelationLink> = CirclesLinkStore.live,
        levelEvents: AnyPublisher<RelationLevelRaisedEvent, Never> = RelationEvents.levelRaised,
        ownGestures: AnyPublisher<OwnRelationGesture, Never> = OwnRelationGestures.applied,
        publishClosePeople: @escaping @MainActor ([RelationLink], [String: CirclePerson]) -> Void = { _, _ in }
    ) {
        self.publishClosePeople = publishClosePeople
        self.relations = relations
        self.friendService = friendService
        self.peopleResolver = people
        self.offlineQueue = offlineQueue
        self.networkMonitor = networkMonitor
        self.languageCode = languageCode
        self.configCache = configCache
        self.levelTitles = CircleLevelTitles(config: configCache.cached(), language: languageCode)
        self.now = now
        self.linksStore = linksStore
        levelSubscription = levelEvents
            .relay(through: OrderedEventLane()) { [weak self] event in await self?.receive(levelRaised: event) }
        gestureSubscription = ownGestures
            .relay(through: OrderedEventLane()) { [weak self] gesture in await self?.receive(gesture) }
    }

    nonisolated deinit {
        revalidationTask?.cancel()
    }

    static var interfaceLanguageCode: String {
        let preferred = Locale.preferredLanguages.first ?? "fr"
        return Locale(identifier: preferred).language.languageCode?.identifier ?? "fr"
    }

    // MARK: - Lecture

    /// Les liens qui se listent : Connaissance et au-dessus.
    var visibleLinks: [RelationLink] {
        links.filter { $0.effectiveLevel >= .acquaintance }
    }

    var visibleLinkCount: Int { visibleLinks.count }

    var sections: [Section] {
        let visible = visibleLinks
        return Self.displayedLevels.compactMap { level in
            let rows = visible
                .filter { $0.effectiveLevel == level }
                .map { Row(link: $0, person: people[$0.userId]) }
                .sorted { Self.sortKey($0) < Self.sortKey($1) }
            return rows.isEmpty ? nil : Section(level: level, rows: rows)
        }
    }

    private static func sortKey(_ row: Row) -> String {
        (row.person?.name ?? "\u{FFFF}").lowercased() + row.id
    }

    /// Squelette : cache FROID et rien encore peint — jamais un spinner sur un cache non vide.
    var showsSkeleton: Bool {
        visibleLinks.isEmpty && loadState == .loading
    }

    var isEmptyState: Bool {
        guard visibleLinks.isEmpty else { return false }
        return loadState == .loaded || loadState == .cachedFresh || loadState == .cachedStale
    }

    var isOffline: Bool { loadState == .offline }

    var errorMessage: String? {
        guard case .error = loadState else { return nil }
        return String(localized: "circles.error.load", defaultValue: "Impossible de charger tes cercles", bundle: .main)
    }

    func title(of level: RelationLevel) -> String {
        levelTitles.title(of: level)
    }

    func icon(of level: RelationLevel) -> String {
        levelTitles.icon(of: level)
    }

    // MARK: - Le rail de sections

    /// Les sections non vides, dans l'ordre de la liste : « Demandes de montée », puis un niveau par section.
    var railSections: [CirclesSection] {
        Self.railSections(hasRaises: !incomingRaises.isEmpty || !outgoingRaises.isEmpty, levels: sections.map(\.level))
    }

    /// Le compte du titre de section, et donc de sa puce.
    func railCount(of section: CirclesSection) -> Int {
        switch section {
        case .raises:
            return incomingRaises.count + outgoingRaises.count
        case .level(let level):
            return sections.first { $0.level == level }?.rows.count ?? 0
        }
    }

    func railTitle(of section: CirclesSection) -> String {
        switch section {
        case .raises: return CirclesSection.raisesTitle
        case .level(let level): return title(of: level)
        }
    }

    nonisolated static func railSections(hasRaises: Bool, levels: [RelationLevel]) -> [CirclesSection] {
        (hasRaises ? [CirclesSection.raises] : []) + levels.map { CirclesSection.level($0) }
    }

    /// La section où « Mes cercles » se pose quand on l'ouvre sur un niveau (#18685) : seulement si ce niveau se liste
    /// et a quelqu'un ; sinon l'écran s'ouvre en haut.
    func focusTarget(for level: RelationLevel?) -> RelationLevel? {
        guard let level else { return nil }
        return sections.contains { $0.level == level } ? level : nil
    }

    /// Le cran que j'ai demandé à cette personne et qui attend sa réponse : l'optimiste d'abord, puis la demande servie.
    func pendingLevel(for userId: String) -> RelationLevel? {
        pendingTargets[userId] ?? outgoingRaises.first { $0.receiverId == userId }?.requestedLevel
    }

    func name(of userId: String, fallback: String? = nil) -> String {
        people[userId]?.name ?? fallback ?? String(localized: "common.unknown", defaultValue: "Inconnu", bundle: .main)
    }

    // MARK: - Chargement

    /// Les liens, les demandes en attente et les noms des niveaux partent ensemble (#26653).
    func load(forceNetwork: Bool = false) async {
        async let titles: Void = loadConfig()
        await loadCircles(forceNetwork: forceNetwork)
        await titles
    }

    private func loadCircles(forceNetwork: Bool) async {
        let edits = raiseEdits
        async let pending = pendingRequests()
        await loadLinks(forceNetwork: forceNetwork)
        placeRaises(await pending, since: edits)
    }

    private func loadLinks(forceNetwork: Bool) async {
        let relations = self.relations
        let store = await linksStore()
        let loader = CacheFirstLoader(store: store, key: Self.cacheKey, networkMonitor: networkMonitor)
        revalidationTask?.cancel()
        let fetch: @Sendable () async throws -> [RelationLink] = { try await relations.links() }
        let setLoadState: @MainActor @Sendable (LoadState) -> Void = { [weak self] state in
            self?.loadState = state
        }
        let apply: @MainActor @Sendable ([RelationLink]) -> Void = { [weak self] served in
            self?.links = served
        }
        if forceNetwork {
            await loader.refresh(fetch: fetch, setLoadState: setLoadState, apply: apply)
        } else {
            revalidationTask = await loader.load(fetch: fetch, setLoadState: setLoadState, apply: apply)
        }
        await resolveMissingPeople()
        await revalidationTask?.value
        await resolveMissingPeople()
        publishClosePeople(links, people)
    }

    /// Mon geste, fait sur un autre de mes appareils et déjà écrit au cache (#19366) : l'écran ouvert s'y repeint. Une
    /// liste qui porte déjà ce niveau ne bouge pas ; seule une copie périmée part au réseau.
    func receive(_ gesture: OwnRelationGesture) async {
        guard loadState != .idle else { return }
        switch gesture {
        case .lowered(let event):
            guard let row = links.first(where: { $0.userId == event.userId }), row.lowered(by: event) != row else { return }
        case .blocked(let userId):
            guard links.contains(where: { $0.userId == userId }) else { return }
        case .unblocked:
            break
        }
        await loadLinks(forceNetwork: false)
    }

    private func resolveMissingPeople() async {
        let unresolved = visibleLinks.map(\.userId).filter { people[$0] == nil }
        guard !unresolved.isEmpty else { return }
        let resolved = await peopleResolver.people(for: unresolved)
        people.merge(resolved) { _, new in new }
    }

    private func pendingRequests() async -> [FriendRequest]? {
        try? await friendService.pendingRequests()
    }

    /// Rangées APRÈS l'arrivée des liens : c'est la personne liée qui dit le sens de la demande. Une réponse ou un retrait
    /// donnés pendant la lecture en savent plus qu'elle ; une lecture échouée garde l'affiché.
    private func placeRaises(_ pending: [FriendRequest]?, since edits: Int) {
        guard let pending, edits == raiseEdits else { return }
        let linked = Set(visibleLinks.map(\.userId))
        let waiting = pending.filter { $0.status == "pending" }
        incomingRaises = waiting.filter { linked.contains($0.senderId) }
        outgoingRaises = waiting.filter { linked.contains($0.receiverId) }
        requestsOutsideCircles = waiting.filter { !linked.contains($0.senderId) && !linked.contains($0.receiverId) }
        // Lue avant une montée, la réponse porte encore la demande que cette montée a soldée.
        settleRaises()
    }

    /// Les demandes telles que les liens les laissent : une demande pour un niveau atteint est soldée, celle d'une
    /// personne qui vient d'entrer dans mes cercles y paraît.
    private func settleRaises() {
        let levels = Dictionary(visibleLinks.map { ($0.userId, $0.effectiveLevel) }, uniquingKeysWith: max)
        func isOpen(_ request: FriendRequest, with userId: String) -> Bool {
            guard let level = levels[userId], let requested = request.requestedLevel else { return true }
            return requested > level
        }
        let entered = requestsOutsideCircles.filter { levels[$0.senderId] != nil || levels[$0.receiverId] != nil }
        let incoming = (incomingRaises + entered.filter { levels[$0.senderId] != nil }).filter { isOpen($0, with: $0.senderId) }
        let outgoing = (outgoingRaises + entered.filter { levels[$0.receiverId] != nil }).filter { isOpen($0, with: $0.receiverId) }
        requestsOutsideCircles.removeAll { request in entered.contains { $0.id == request.id } }
        if incoming != incomingRaises { incomingRaises = incoming }
        if outgoing != outgoingRaises { outgoingRaises = outgoing }
    }

    private func loadConfig() async {
        guard let served = try? await relations.config() else { return }
        configCache.save(served)
        let next = CircleLevelTitles(config: served, language: languageCode)
        if next != levelTitles { levelTitles = next }
    }

    // MARK: - Demander un cran (optimiste)

    /// Instantané -> local -> file durable -> retour arrière. La demande part par l'outbox (`.sendFriendRequest` +
    /// `targetLevel`) : hors ligne elle attend la reconnexion, et la file rend `.exhausted` si le serveur la refuse
    /// pour de bon (saut de phase, inéligibilité) — l'état local est alors défait.
    @discardableResult
    func requestRaise(_ link: RelationLink) async -> Bool {
        guard case .available(let target) = link.raiseOffer(now: now()), pendingLevel(for: link.userId) == nil else {
            return false
        }
        let snapshot = pendingTargets
        let userId = link.userId
        pendingTargets[userId] = target
        do {
            try await CircleRaiseSender(offlineQueue: offlineQueue).send(to: userId, level: target) { [weak self] in
                self?.pendingTargets[userId] = nil
                self?.notice = String(localized: "circles.notice.requestFailed", defaultValue: "Impossible d'envoyer la demande", bundle: .main)
                HapticFeedback.error()
            }
            HapticFeedback.success()
            return true
        } catch {
            pendingTargets = snapshot
            notice = String(localized: "circles.notice.requestFailed", defaultValue: "Impossible d'envoyer la demande", bundle: .main)
            HapticFeedback.error()
            return false
        }
    }

    // MARK: - Répondre à une demande de montée

    /// Une demande de SANG ne s'accepte pas par `PATCH accept` (le serveur répond `RELATION_RITUAL_REQUIRED`) :
    /// on ouvre le rituel, qui est le seul chemin vers le Sang. La demande reste affichée jusqu'au scellement.
    func accept(_ request: FriendRequest) async {
        if request.requestedLevel == .blood {
            openRitual(with: request.senderId, fallbackName: request.sender?.name)
            return
        }
        await respond(to: request, action: .accept)
    }

    func decline(_ request: FriendRequest) async {
        await respond(to: request, action: .reject)
    }

    func openRitual(with userId: String, fallbackName: String? = nil) {
        ritualTarget = CircleRitualTarget(userId: userId, name: name(of: userId, fallback: fallbackName))
    }

    private func respond(to request: FriendRequest, action: RespondFriendRequestPayload.Action) async {
        let snapshot = incomingRaises
        raiseEdits += 1
        incomingRaises.removeAll { $0.id == request.id }
        let cmid = ClientMutationId.generate()
        observeRespondOutcome(cmid: cmid, request: request)
        let payload = RespondFriendRequestPayload(clientMutationId: cmid, friendRequestId: request.id, action: action)
        do {
            try await offlineQueue.enqueue(.respondFriendRequest, payload: payload, conversationId: nil)
            HapticFeedback.success()
        } catch {
            incomingRaises = snapshot
            notice = String(localized: "circles.notice.respondFailed", defaultValue: "Impossible de répondre à la demande", bundle: .main)
            HapticFeedback.error()
        }
    }

    private func observeRespondOutcome(cmid: String, request: FriendRequest) {
        let queue = offlineQueue
        Task { @MainActor [weak self] in
            let stream = await queue.outcomeStream(for: cmid)
            for await event in stream {
                guard case .exhausted = event, let self else { continue }
                if !self.incomingRaises.contains(where: { $0.id == request.id }) {
                    self.incomingRaises = (self.incomingRaises + [request]).sorted { $0.createdAt > $1.createdAt }
                }
                self.notice = String(localized: "circles.notice.respondFailed", defaultValue: "Impossible de répondre à la demande", bundle: .main)
                HapticFeedback.error()
            }
        }
    }

    /// Retirer une demande que j'ai envoyée : `action=dismiss`, en direct (elle suppose le réseau).
    func cancel(_ request: FriendRequest) async {
        let snapshot = outgoingRaises
        raiseEdits += 1
        outgoingRaises.removeAll { $0.id == request.id }
        do {
            try await friendService.deleteRequest(requestId: request.id)
        } catch {
            outgoingRaises = snapshot
            notice = String(localized: "circles.notice.cancelFailed", defaultValue: "Impossible d'annuler la demande", bundle: .main)
            HapticFeedback.error()
        }
    }

    // MARK: - Événements du lien

    /// Le niveau effectif a monté : le lien et les demandes soldées bougent tout de suite, et seuls les liens se relisent
    /// (la progression du nouveau cran) — ni les demandes, ni les noms des niveaux (#26653).
    func receive(levelRaised event: RelationLevelRaisedEvent) async {
        pendingTargets[event.userId] = nil
        links = links.map { $0.userId == event.userId ? $0.raised(to: event.level) : $0 }
        settleRaises()
        await loadLinks(forceNetwork: true)
        settleRaises()
    }

    /// Le rituel s'est refermé (scellé ou abandonné) : la feuille part, les liens se relisent, et le Sang atteint solde
    /// sa demande.
    func ritualFinished() async {
        ritualTarget = nil
        await loadLinks(forceNetwork: true)
        settleRaises()
    }
}

// MARK: - Les sections de « Mes cercles »

/// Une section de « Mes cercles » (V3 de la planche des vues complexes) : les demandes de montée, puis un
/// niveau. « Pour monter » de la planche n'existe pas encore sur iOS : ni section, ni puce.
nonisolated enum CirclesSection: Hashable, Sendable {
    case raises
    case level(RelationLevel)

    /// La clé des identifiants d'accessibilité.
    var key: String {
        switch self {
        case .raises: return "raises"
        case .level(let level): return level.rawValue.lowercased()
        }
    }

    static var raisesTitle: String {
        String(localized: "circles.section.requests", defaultValue: "Demandes de montée", bundle: .main)
    }
}
