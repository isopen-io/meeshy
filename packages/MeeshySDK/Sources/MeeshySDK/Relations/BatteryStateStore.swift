import Combine
import Foundation

/// Où l'état de la batterie des autres survit à un démarrage à froid. Isolé pour être remplacé en test.
public protocol BatteryStatePersisting: Sendable {
    func load() -> [BatteryReaderState]
    func save(_ states: [BatteryReaderState])
    /// Les niveaux reçus par « Tu as la charge ? », gardés à part pour survivre au resynchronisation des épisodes.
    func loadAnswered() -> [BatteryReaderState]
    func saveAnswered(_ states: [BatteryReaderState])
}

public extension BatteryStatePersisting {
    func loadAnswered() -> [BatteryReaderState] { [] }
    func saveAnswered(_ states: [BatteryReaderState]) {}
}

/// L'état de la batterie des autres, cache d'abord (#14147) : ce qui a été servi se montre tout de suite, la socket
/// et l'instantané REST le corrigent ensuite. Hors épisode — `battery:cleared`, absence de l'instantané ou relevé
/// plus vieux que `BatteryContract.stateTtl` — la personne n'a plus d'état, donc plus d'icône.
///
/// Un niveau RÉPONDU (« Tu as la charge ? », `battery:ask-answered`) n'est pas un épisode : la resynchronisation des
/// épisodes (instantané, `battery:cleared`, relecture REST) ne l'efface pas. Il tient jusqu'à ce qu'un état plus
/// récent de la même personne arrive, ou `answeredHold` après sa mesure.
@MainActor
public final class BatteryStateStore: ObservableObject {

    public static let shared = BatteryStateStore(persistence: UserDefaultsBatteryStatePersistence())

    /// Combien de temps un niveau répondu tient face à la resynchronisation des épisodes.
    public static let answeredHold: TimeInterval = 30 * 60

    @Published public private(set) var states: [String: BatteryReaderState]

    private let persistence: BatteryStatePersisting
    private let now: () -> Date
    private var answered: [String: BatteryReaderState]

    nonisolated deinit {}

    public init(persistence: BatteryStatePersisting, now: @escaping () -> Date = { Date() }) {
        self.persistence = persistence
        self.now = now
        let at = now()
        let states = Dictionary(
            persistence.load().filter { !$0.isExpired(at: at) }.map { ($0.userId, $0) },
            uniquingKeysWith: { lhs, rhs in lhs.measuredAt >= rhs.measuredAt ? lhs : rhs }
        )
        self.states = states
        self.answered = Dictionary(
            persistence.loadAnswered()
                .filter { states[$0.userId] == $0 && at.timeIntervalSince($0.measuredAt) <= Self.answeredHold }
                .map { ($0.userId, $0) },
            uniquingKeysWith: { lhs, rhs in lhs.measuredAt >= rhs.measuredAt ? lhs : rhs }
        )
    }

    /// L'état servi pour une personne, `nil` hors épisode — et `nil` pour un niveau répondu passé son délai.
    public func state(for userId: String) -> BatteryReaderState? {
        let at = now()
        guard let state = states[userId], !state.isExpired(at: at) else { return nil }
        if answered[userId] == state, !Self.holds(state, at: at) { return nil }
        return state
    }

    /// `battery:changed` : un relevé plus ancien que celui qu'on tient ne le remplace pas.
    public func apply(_ event: BatteryChanged) {
        if let held = states[event.userId], held.measuredAt > event.state.measuredAt { return }
        commit(releasing: [event.userId]) { $0[event.userId] = event.state }
    }

    /// `battery:ask-answered` : le niveau que la personne m'a envoyé, tenu face à la resynchronisation des épisodes
    /// jusqu'à un état plus récent ou `answeredHold` après sa mesure.
    public func applyAnswered(_ state: BatteryReaderState) {
        if let held = states[state.userId], held.measuredAt > state.measuredAt { return }
        commit(pinning: state) { $0[state.userId] = state }
    }

    /// `battery:cleared` : l'épisode est clos OU le lien ne me sert plus la batterie de cette personne — le serveur
    /// ne distingue pas les deux, donc l'état s'efface, niveau répondu compris (même loi sur les trois clients).
    public func apply(_ event: BatteryCleared) {
        guard states[event.userId] != nil || answered[event.userId] != nil else { return }
        commit(releasing: [event.userId]) { $0[event.userId] = nil }
    }

    /// L'instantané REST fait foi : ce qu'il ne porte plus n'est plus en épisode. Un niveau répondu encore tenu reste,
    /// sauf si l'instantané porte un état plus récent de la même personne.
    public func reconcile(with snapshot: [BatteryReaderState]) {
        let at = now()
        var fresh = Dictionary(
            snapshot.filter { !$0.isExpired(at: at) }.map { ($0.userId, $0) },
            uniquingKeysWith: { lhs, rhs in lhs.measuredAt >= rhs.measuredAt ? lhs : rhs }
        )
        for (userId, pinned) in answered where Self.holds(pinned, at: at) {
            if let served = fresh[userId], served.measuredAt > pinned.measuredAt { continue }
            fresh[userId] = pinned
        }
        let released = Set(answered.keys).filter { fresh[$0] != answered[$0] }
        guard fresh != states || !released.isEmpty else { return }
        commit(releasing: released) { $0 = fresh }
    }

    /// Le relevé d'UNE personne, relu par REST (`nil` = hors épisode). Un niveau répondu plus récent reste.
    public func replace(userId: String, with state: BatteryReaderState?) {
        if let pinned = heldAnswer(for: userId), state.map({ $0.measuredAt <= pinned.measuredAt }) ?? true { return }
        guard states[userId] != state else { return }
        commit(releasing: [userId]) { $0[userId] = state }
    }

    /// À la déconnexion : rien ne survit au compte.
    public func reset() {
        guard !states.isEmpty || !answered.isEmpty else { return }
        commit(releasing: Set(answered.keys)) { $0 = [:] }
    }

    /// Le niveau répondu encore tenu pour cette personne, `nil` sinon.
    private func heldAnswer(for userId: String) -> BatteryReaderState? {
        guard let pinned = answered[userId], states[userId] == pinned, Self.holds(pinned, at: now()) else { return nil }
        return pinned
    }

    private static func holds(_ answer: BatteryReaderState, at now: Date) -> Bool {
        now.timeIntervalSince(answer.measuredAt) <= answeredHold
    }

    private func commit(releasing released: Set<String> = [], pinning pinned: BatteryReaderState? = nil,
                        _ change: (inout [String: BatteryReaderState]) -> Void) {
        var next = states
        change(&next)
        var nextAnswered = answered.filter { !released.contains($0.key) }
        if let pinned { nextAnswered[pinned.userId] = pinned }
        let answersChanged = nextAnswered != answered
        answered = nextAnswered
        if next != states { states = next }
        persistence.save(Array(next.values))
        if answersChanged { persistence.saveAnswered(Array(nextAnswered.values)) }
    }
}

/// La persistance par défaut : un JSON dans `UserDefaults` (aucune donnée sensible au sens du Keychain — un
/// niveau de batterie servi, borné à 24 h).
public struct UserDefaultsBatteryStatePersistence: BatteryStatePersisting {
    private let key: String
    private let suiteName: String?

    public init(key: String = "me.meeshy.battery.states", suiteName: String? = nil) {
        self.key = key
        self.suiteName = suiteName
    }

    private var defaults: UserDefaults { suiteName.flatMap(UserDefaults.init(suiteName:)) ?? .standard }

    public func load() -> [BatteryReaderState] {
        guard let data = defaults.data(forKey: key) else { return [] }
        return (try? JSONDecoder().decode([BatteryReaderState].self, from: data)) ?? []
    }

    public func save(_ states: [BatteryReaderState]) {
        guard let data = try? JSONEncoder().encode(states) else { return }
        defaults.set(data, forKey: key)
    }

    public func loadAnswered() -> [BatteryReaderState] {
        guard let data = defaults.data(forKey: answeredKey) else { return [] }
        return (try? JSONDecoder().decode([BatteryReaderState].self, from: data)) ?? []
    }

    public func saveAnswered(_ states: [BatteryReaderState]) {
        guard let data = try? JSONEncoder().encode(states) else { return }
        defaults.set(data, forKey: answeredKey)
    }

    private var answeredKey: String { key + ".answered" }
}
