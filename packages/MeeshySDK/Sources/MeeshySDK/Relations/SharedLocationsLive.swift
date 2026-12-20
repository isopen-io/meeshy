import Combine
import Foundation

/// La position qu'une personne me partage, CHEZ MOI : telle que servie, et jusqu'à quand au plus (horloge de l'appareil).
public struct SharedLocationEntry: Equatable, Sendable {
    public let latitude: Double
    public let longitude: Double
    public let precision: SharedLocationPrecision
    public let radiusMeters: Double
    public let updatedAt: Date
    public let deadline: Date
    /// Le cercle servi avec la position (`nil` : non servi).
    public let circle: RelationLevel?
    /// Le mouvement servi avec la position (#19887) ; `nil` : non servi.
    public let motion: SharedLocationMotion?
    /// L'arrivée servie avec la position (#24806) ; `nil` : non servie, ou effacée par un envoi qui ne la porte plus.
    public let arrival: SharedLocationArrival?

    public init(latitude: Double, longitude: Double, precision: SharedLocationPrecision, radiusMeters: Double,
                updatedAt: Date, deadline: Date, circle: RelationLevel? = nil, motion: SharedLocationMotion? = nil,
                arrival: SharedLocationArrival? = nil) {
        self.latitude = latitude
        self.longitude = longitude
        self.precision = precision
        self.radiusMeters = radiusMeters
        self.updatedAt = updatedAt
        self.deadline = deadline
        self.circle = circle
        self.motion = motion
        self.arrival = arrival
    }
}

/// LES POSITIONS QU'ON ME PARTAGE, SUR iOS (#16983, réception de #14109 ; iso du web `shared-locations-live.ts`, #16984).
///
/// - `location:share-changed` REMPLACE la position gardée d'une personne, telle que servie : une montée de précision
///   la rend plus fine sans recharger, une baisse la rend plus grossière. Une position plus ancienne que celle gardée
///   n'écrase rien.
/// - `location:share-ended` l'efface (arrêt, baisse sous Ami, blocage, retrait).
/// - Sans nouvel envoi, la position s'éteint au PLUS TÔT de deux bornes : `expiresAt`, le terme choisi par l'émetteur
///   (une position ancienne rejouée par un rattrapage ne lui survit pas), et sa durée de vie servie comptée à
///   l'horloge de l'APPAREIL depuis la réception (une horloge en retard ne la prolonge pas), jamais au-delà des 8 h.
/// - À chaque socket accrochée, et à chaque emprise que la carte demande, `GET /relations/locations` rattrape : le
///   rattrapage FAIT FOI dans son emprise à l'instant où il est parti — une fin survenue pendant la coupure efface la
///   position au lieu de la laisser jusqu'à son terme ; ce qui est arrivé pendant la demande reste.
/// - Ma propre position (un autre de mes appareils) ne s'affiche pas ici.
///
/// - Une personne en pause par son mode fantôme (#19562) n'a plus de position chez moi : elle est dans `ghosts`, avec son
///   seul cercle. Le rattrapage du MONDE fait foi sur les fantômes ; une position reçue ou une fin efface le fantôme.
///
/// Le serveur a déjà jugé (niveau, consentement, blocage, précision) : ce magasin ne rejuge rien et ne rend rien plus
/// précis que servi.
///
/// - Les positions en direct se gardent par un `SharedLocationsKeeping` (#24912), CHIFFRÉ et vidé à la déconnexion :
///   l'état entier à chaque changement, relu au lancement sans ce qui a passé son échéance. Une position reçue ou une
///   fin arrivée avant la relecture gagne sur la gardée, et un rattrapage du monde fait avant elle la rend caduque. Les
///   fantômes et les positions connues ne se gardent pas.
///
/// - Le dernier point d'un partage TERMINÉ reste dans `lastSeen` (#24976) :
///   `shownKnown` le peint comme une position connue tant que `SharedLocationLastSeen.keptFor` n'a pas passé et que
///   `keepsLastSeenOf` admet la personne (l'app y met l'amitié acceptée). Seuls un arrêt servi (`reason: stopped`) et le
///   terme atteint en laissent un ; une fin sans raison (retrait, fantôme, baisse, blocage) n'en laisse aucun, et un
///   fantôme efface celui qui restait.
///
/// - Un OUBLI (#24979 : fantôme, blocage, baisse de cercle) efface ce que je savais de la personne jusqu'à son instant —
///   dernier point et position connue — et le retient pour qu'aucune relecture du disque ni réponse tardive ne le
///   ramène. L'événement direct (`location:share-forgotten`, pour l'auteur du geste) retire aussi sa position en direct ;
///   le `forgotten[]` du rattrapage n'y touche jamais, une position servie venant d'un partage postérieur.
@MainActor
public final class SharedLocationsLive: ObservableObject {

    public typealias Snapshot = @Sendable @concurrent (SharedLocationBounds?) async throws -> [SharedLocationChanged]
    public typealias Served = @Sendable @concurrent (SharedLocationBounds?) async throws -> SharedLocationSnapshot

    @Published public private(set) var byUser: [String: SharedLocationEntry] = [:]
    /// Ceux dont la position est en pause par fantôme : qui et de quel cercle, jamais où ni quand.
    @Published public private(set) var ghosts: [String: SharedLocationGhost] = [:]
    /// « Tu es où ? » (#23175) : la dernière position connue de chacun, sans TTL. Une personne servie en direct ou en
    /// fantôme garde sa ligne ici, mais la carte ne la montre pas (`shownKnown`) : la position la plus vivante gagne.
    @Published public private(set) var known: [String: LocationKnownPosition] = [:]
    @Published public private(set) var lastSeen: [String: SharedLocationEntry] = [:]

    private let viewerId: () -> String?
    private let snapshot: Served
    private let now: () -> Date
    private var arrivals = 0
    private var arrivedAt: [String: Int] = [:]
    private var knownArrivedAt: [String: Int] = [:]
    private var expiry: Task<Void, Never>?
    private var cancellables = Set<AnyCancellable>()
    private let keeper: (any SharedLocationsKeeping)?
    private let keepsLastSeenOf: (String) -> Bool
    private var keeping: Task<Void, Never>?
    private var restoring = false
    private var settledBeforeRestore: Set<String> = []
    private var worldServedBeforeRestore = false
    private var forgottenAt: [String: Date] = [:]

    nonisolated deinit {}

    /// Un rattrapage qui ne sert que des positions (aucun fantôme) : la forme d'avant #19562.
    public convenience init(
        viewerId: @escaping () -> String?,
        snapshot: @escaping Snapshot,
        changedEvents: AnyPublisher<SharedLocationChanged, Never> = SharedLocationEvents.changed,
        endedEvents: AnyPublisher<SharedLocationEnded, Never> = SharedLocationEvents.ended,
        forgottenEvents: AnyPublisher<SharedLocationForgotten, Never> = SharedLocationEvents.forgotten,
        connected: AnyPublisher<Bool, Never>,
        now: @escaping () -> Date = { Date() },
        keeper: (any SharedLocationsKeeping)? = nil,
        keepsLastSeenOf: @escaping (String) -> Bool = { _ in true }
    ) {
        self.init(viewerId: viewerId,
                  served: { bounds in try await SharedLocationSnapshot(items: snapshot(bounds)) },
                  changedEvents: changedEvents, endedEvents: endedEvents, forgottenEvents: forgottenEvents,
                  connected: connected, now: now, keeper: keeper,
                  keepsLastSeenOf: keepsLastSeenOf)
    }

    public init(
        viewerId: @escaping () -> String?,
        served snapshot: @escaping Served,
        changedEvents: AnyPublisher<SharedLocationChanged, Never> = SharedLocationEvents.changed,
        endedEvents: AnyPublisher<SharedLocationEnded, Never> = SharedLocationEvents.ended,
        forgottenEvents: AnyPublisher<SharedLocationForgotten, Never> = SharedLocationEvents.forgotten,
        connected: AnyPublisher<Bool, Never>,
        now: @escaping () -> Date = { Date() },
        keeper: (any SharedLocationsKeeping)? = nil,
        keepsLastSeenOf: @escaping (String) -> Bool = { _ in true }
    ) {
        self.viewerId = viewerId
        self.snapshot = snapshot
        self.now = now
        self.keeper = keeper
        self.keepsLastSeenOf = keepsLastSeenOf
        restoreKept()
        let lane = OrderedEventLane()
        changedEvents
            .relay(through: lane) { [weak self] changed in await self?.receive(changed) }
            .store(in: &cancellables)
        endedEvents
            .relay(through: lane) { [weak self] ended in await self?.end(ended) }
            .store(in: &cancellables)
        forgottenEvents
            .relay(through: lane) { [weak self] forgotten in await self?.forget(forgotten) }
            .store(in: &cancellables)
        connected
            .removeDuplicates()
            .filter { $0 }
            .relay(through: lane) { [weak self] _ in await self?.catchUp(within: nil) }
            .store(in: &cancellables)
        lane.store(in: &cancellables)
    }

    // MARK: - Recevoir

    public func receive(_ changed: SharedLocationChanged) {
        guard changed.userId != viewerId() else { return }
        if restoring { settledBeforeRestore.insert(changed.userId) }
        if let kept = byUser[changed.userId], changed.updatedAt < kept.updatedAt { return }
        let instant = now()
        let deadline = min(instant.addingTimeInterval(changed.lifetime), changed.expiresAt)
        guard deadline > instant else {
            clear(changed.userId)
            return
        }
        arrivals += 1
        arrivedAt[changed.userId] = arrivals
        defer { persist() }
        byUser[changed.userId] = SharedLocationEntry(
            latitude: changed.latitude,
            longitude: changed.longitude,
            precision: changed.precision,
            radiusMeters: changed.radiusMeters,
            updatedAt: changed.updatedAt,
            deadline: deadline,
            circle: changed.circle,
            motion: changed.motion,
            arrival: changed.arrival
        )
        if ghosts[changed.userId] != nil { ghosts.removeValue(forKey: changed.userId) }
        scheduleExpiry()
    }

    /// La position s'efface, sans rien laisser : la forme sûre quand la raison de la fin n'est pas connue.
    public func clear(_ userId: String) {
        retire(userId, leavesTrace: false)
    }

    /// Une fin servie : seul un ARRÊT par la personne laisse son dernier point dans `lastSeen` (#24976).
    public func end(_ ended: SharedLocationEnded) {
        retire(ended.userId, leavesTrace: ended.reason == .stopped)
    }

    private func retire(_ userId: String, leavesTrace: Bool) {
        if restoring { settledBeforeRestore.insert(userId) }
        arrivedAt.removeValue(forKey: userId)
        if ghosts[userId] != nil { ghosts.removeValue(forKey: userId) }
        guard let ended = byUser[userId] else { return }
        byUser.removeValue(forKey: userId)
        if leavesTrace, !SharedLocationForgotten.covers(forgottenAt, userId: userId, at: ended.updatedAt) {
            lastSeen[userId] = SharedLocationLastSeen.trace(of: ended)
            persistLastSeen()
        }
        scheduleExpiry()
        persist()
    }

    /// L'oubli servi en direct à l'auteur du geste : sa position en direct part aussi, si elle n'est pas plus récente.
    public func forget(_ forgotten: SharedLocationForgotten) {
        if let live = byUser[forgotten.userId], live.updatedAt <= forgotten.at {
            retire(forgotten.userId, leavesTrace: false)
        }
        forgetUntil(forgotten)
    }

    /// Le dernier point et la position connue datés d'au plus l'oubli s'effacent, et l'oubli est retenu.
    func forgetUntil(_ forgotten: SharedLocationForgotten) {
        guard forgotten.userId != viewerId() else { return }
        let limit = max(forgotten.at, forgottenAt[forgotten.userId] ?? .distantPast)
        forgottenAt[forgotten.userId] = limit
        if let trace = lastSeen[forgotten.userId], trace.updatedAt <= limit { forgetLastSeen(forgotten.userId) }
        if let position = known[forgotten.userId], position.at <= limit { clearKnown(forgotten.userId) }
    }

    private func forgetLastSeen(_ userId: String) {
        guard lastSeen.removeValue(forKey: userId) != nil else { return }
        persistLastSeen()
    }

    /// Attend que la relecture et les écritures déjà parties sur le disque soient faites.
    public func settled() async {
        await keeping?.value
    }

    // MARK: - La dernière position connue

    /// Une réponse « Oui » reçue : elle remplace la position connue de la personne, sauf une plus ancienne.
    public func receiveKnown(_ position: LocationKnownPosition) {
        guard position.userId != viewerId() else { return }
        if let kept = known[position.userId], position.at < kept.at { return }
        if SharedLocationForgotten.covers(forgottenAt, userId: position.userId, at: position.at) { return }
        arrivals += 1
        knownArrivedAt[position.userId] = arrivals
        known[position.userId] = position
    }

    public func clearKnown(_ userId: String) {
        knownArrivedAt.removeValue(forKey: userId)
        guard known[userId] != nil else { return }
        known.removeValue(forKey: userId)
    }

    /// Les positions connues à peindre, la plus récente par personne (« Tu es où ? » ou dernier point d'un partage
    /// terminé) : ni la mienne, ni celle d'une personne présente en direct ou en fantôme.
    public var shownKnown: [LocationKnownPosition] {
        let traces = SharedLocationLastSeen.shown(lastSeen, at: now(), keeping: keepsLastSeenOf)
        return LocationKnownPosition.shown(SharedLocationLastSeen.latest(Array(known.values) + traces),
                                           excluding: Set(byUser.keys).union(ghosts.keys))
    }

    /// Le rattrapage du MONDE fait foi sur les positions connues (la passerelle efface ce qu'elle ne sert plus : retrait,
    /// rétrogradation, blocage, fantôme) ; celui d'une emprise n'en retire aucune. Une réponse arrivée après le départ
    /// de la demande reste.
    func reconcileKnown(_ served: [LocationKnownPosition], mark: Int, within bounds: SharedLocationBounds?) {
        if bounds == nil {
            let kept = Set(served.map(\.userId))
            known.keys.filter { !kept.contains($0) && (knownArrivedAt[$0] ?? 0) <= mark }.forEach(clearKnown)
        }
        served.filter { (knownArrivedAt[$0.userId] ?? 0) <= mark }.forEach { position in
            guard position.userId != viewerId(),
                  !SharedLocationForgotten.covers(forgottenAt, userId: position.userId, at: position.at) else { return }
            known[position.userId] = position
        }
    }

    /// Le repère d'une demande de rattrapage : ce qui arrive APRÈS lui n'est pas effacé par la réponse.
    public func mark() -> Int { arrivals }

    /// Le rattrapage fait foi dans son emprise (`nil` = toute la carte) : une position gardée DANS l'emprise que la
    /// réponse ne sert plus s'efface, sauf si elle est arrivée après le départ de la demande. Hors de l'emprise, rien
    /// ne bouge — la réponse ne dit rien de ce qu'elle ne couvrait pas.
    public func reconcile(_ items: [SharedLocationChanged], mark: Int, within bounds: SharedLocationBounds?) {
        if restoring && bounds == nil { worldServedBeforeRestore = true }
        let served = Set(items.map(\.userId))
        byUser
            .filter { userId, entry in
                !served.contains(userId)
                    && (arrivedAt[userId] ?? 0) <= mark
                    && (bounds?.contains(latitude: entry.latitude, longitude: entry.longitude) ?? true)
            }
            .keys
            .forEach(clear)
        items.forEach(receive)
    }

    /// Le rattrapage avec ses fantômes : les positions comme ci-dessus ; un fantôme servi efface la position gardée de
    /// la personne (sauf une position arrivée après le départ de la demande) ; le rattrapage du MONDE (`nil`) retire
    /// les fantômes qu'il ne sert plus, celui d'une emprise n'en retire aucun (un fantôme n'a pas de lieu).
    public func reconcile(_ snapshot: SharedLocationSnapshot, mark: Int, within bounds: SharedLocationBounds?) {
        reconcile(snapshot.items, mark: mark, within: bounds)
        snapshot.forgotten.forEach(forgetUntil)
        reconcileKnown(snapshot.known, mark: mark, within: bounds)
        let paused = snapshot.ghosts.filter { $0.userId != viewerId() && (arrivedAt[$0.userId] ?? 0) <= mark }
        if bounds == nil {
            let kept = Set(paused.map(\.userId))
            ghosts.keys.filter { !kept.contains($0) }.forEach { ghosts.removeValue(forKey: $0) }
        }
        paused.forEach { ghost in
            retire(ghost.userId, leavesTrace: false)
            forgetLastSeen(ghost.userId)
            ghosts[ghost.userId] = ghost
        }
    }

    /// Ce qui a passé son échéance s'éteint — le minuteur l'appelle, sans événement du serveur.
    public func expireDue() {
        let instant = now()
        byUser.filter { $0.value.deadline <= instant }.keys.forEach { retire($0, leavesTrace: true) }
    }

    /// Le rattrapage d'une emprise : à la connexion (toute la carte), puis à chaque emprise que la carte montre.
    /// Rend `false` quand le serveur n'a pas répondu : rien n'a bougé, et la carte peut le dire (#21324).
    @discardableResult
    public func catchUp(within bounds: SharedLocationBounds?) async -> Bool {
        let mark = mark()
        guard let served = try? await snapshot(bounds) else { return false }
        reconcile(served, mark: mark, within: bounds)
        return true
    }

    // MARK: - Le disque

    private func restoreKept() {
        guard let keeper else { return }
        restoring = true
        keeping = Task { [weak self] in
            let kept = await keeper.kept()
            let traces = await keeper.keptLastSeen()
            await self?.restore(kept, lastSeen: traces)
        }
    }

    private func restore(_ kept: [SharedLocationKept], lastSeen traces: [SharedLocationKept]) async {
        restoring = false
        restoreLastSeen(traces)
        let instant = now()
        let viewer = viewerId()
        let shown = worldServedBeforeRestore ? [] : kept.filter {
            $0.deadline > instant && $0.id != viewer && !settledBeforeRestore.contains($0.id) && byUser[$0.id] == nil
        }
        shown.forEach { item in
            guard let entry = item.entry else { return }
            byUser[item.id] = entry
        }
        settledBeforeRestore = []
        scheduleExpiry()
        await keeper?.keep(keptNow())
        await keeper?.keepLastSeen(lastSeenNow())
    }

    private func restoreLastSeen(_ traces: [SharedLocationKept]) {
        let instant = now()
        let viewer = viewerId()
        traces.forEach { item in
            guard item.deadline > instant, item.id != viewer, ghosts[item.id] == nil, let entry = item.entry,
                  !SharedLocationForgotten.covers(forgottenAt, userId: item.id, at: entry.updatedAt) else { return }
            if let held = lastSeen[item.id], held.updatedAt >= entry.updatedAt { return }
            lastSeen[item.id] = entry
        }
    }

    private func persistLastSeen() {
        guard let keeper, !restoring else { return }
        let previous = keeping
        keeping = Task { [weak self] in
            await previous?.value
            guard let entries = self?.lastSeenNow() else { return }
            await keeper.keepLastSeen(entries)
        }
    }

    private func lastSeenNow() -> [SharedLocationKept] {
        let instant = now()
        return lastSeen
            .filter { $0.value.deadline > instant }
            .map { SharedLocationKept(userId: $0.key, entry: $0.value) }
            .sorted { $0.id < $1.id }
    }

    private func persist() {
        guard let keeper, !restoring else { return }
        let previous = keeping
        keeping = Task { [weak self] in
            await previous?.value
            guard let entries = self?.keptNow() else { return }
            await keeper.keep(entries)
        }
    }

    private func keptNow() -> [SharedLocationKept] {
        byUser.map { SharedLocationKept(userId: $0.key, entry: $0.value) }.sorted { $0.id < $1.id }
    }

    // MARK: - Interne

    private func scheduleExpiry() {
        expiry?.cancel()
        guard let next = byUser.values.map(\.deadline).min() else {
            expiry = nil
            return
        }
        let delay = max(0, next.timeIntervalSince(now()))
        expiry = Task { [weak self] in
            do {
                try await Task.sleep(for: .seconds(delay))
            } catch {
                return
            }
            self?.expireDue()
        }
    }
}
