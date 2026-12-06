import Combine
import Foundation

/// Où l'état « ne se sent pas bien » des autres survit à un démarrage à froid. Isolé pour être remplacé en test.
public protocol UnwellStatePersisting: Sendable {
    func load() -> [UnwellState]
    func save(_ states: [UnwellState])
}

/// « Ne se sent pas bien » de mes Sangs, cache d'abord (#18749) : ce qui a été servi se montre tout de suite, la socket
/// et l'instantané REST le corrigent ensuite. Un `unwell:declared` REMPLACE l'état tenu (jamais de fusion) — et l'efface
/// quand il est illisible —, `unwell:cleared` l'efface, l'instantané fait foi, et un état dont `expiresAt` est passé ne
/// s'affiche plus — ni au rechargement du cache, qui l'écarte aussi au repos.
@MainActor
public final class UnwellStateStore: ObservableObject {

    public static let shared = UnwellStateStore(persistence: UserDefaultsUnwellStatePersistence())

    @Published public private(set) var states: [String: UnwellState]

    private let persistence: UnwellStatePersisting
    private let now: () -> Date

    nonisolated deinit {}

    public init(persistence: UnwellStatePersisting, now: @escaping () -> Date = { Date() }) {
        self.persistence = persistence
        self.now = now
        let loaded = persistence.load()
        let live = Self.live(loaded, at: now())
        self.states = live
        if live.count != loaded.count { persistence.save(Array(live.values)) }
    }

    /// L'état servi pour une personne, `nil` sans état ou passé `expiresAt`.
    public func state(for userId: String) -> UnwellState? {
        guard let state = states[userId], !state.isExpired(at: now()) else { return nil }
        return state
    }

    /// `unwell:declared` : l'état reçu remplace celui qu'on tient ; un état illisible (`state == nil`) l'efface.
    public func apply(_ event: UnwellDeclared) {
        let next = event.state.flatMap { $0.isExpired(at: now()) ? nil : $0 }
        guard states[event.userId] != next else { return }
        commit { $0[event.userId] = next }
    }

    /// `unwell:cleared`, ou la levée poussée (`circle_signal_cleared`) : l'état s'efface.
    public func clear(userId: String) {
        guard states[userId] != nil else { return }
        commit { $0[userId] = nil }
    }

    /// L'instantané REST fait foi : ce qu'il ne porte plus n'est plus servi.
    public func reconcile(with snapshot: [UnwellState]) {
        let fresh = Self.live(snapshot, at: now())
        guard fresh != states else { return }
        commit { $0 = fresh }
    }

    /// Au changement de compte : rien ne survit au compte.
    public func reset() {
        guard !states.isEmpty else { return }
        commit { $0 = [:] }
    }

    private nonisolated static func live(_ states: [UnwellState], at instant: Date) -> [String: UnwellState] {
        Dictionary(
            states.filter { !$0.isExpired(at: instant) }.map { ($0.userId, $0) },
            uniquingKeysWith: { lhs, rhs in lhs.expiresAt >= rhs.expiresAt ? lhs : rhs }
        )
    }

    private func commit(_ change: (inout [String: UnwellState]) -> Void) {
        var next = states
        change(&next)
        states = next
        persistence.save(Array(next.values))
    }
}

/// La persistance par défaut : un JSON dans `UserDefaults`. Seuls les états voyagent au repos — qui, depuis quand,
/// jusqu'à quand —, et l'expiré en sort au chargement.
public struct UserDefaultsUnwellStatePersistence: UnwellStatePersisting {
    private let key: String
    private let suiteName: String?

    public init(key: String = "me.meeshy.unwell.states", suiteName: String? = nil) {
        self.key = key
        self.suiteName = suiteName
    }

    private var defaults: UserDefaults { suiteName.flatMap(UserDefaults.init(suiteName:)) ?? .standard }

    public func load() -> [UnwellState] {
        guard let data = defaults.data(forKey: key) else { return [] }
        return (try? JSONDecoder().decode([UnwellState].self, from: data)) ?? []
    }

    public func save(_ states: [UnwellState]) {
        guard !states.isEmpty else { return defaults.removeObject(forKey: key) }
        guard let data = try? JSONEncoder().encode(states) else { return }
        defaults.set(data, forKey: key)
    }
}
