import Combine
import Foundation

/// Où le mode de déplacement des autres survit à un démarrage à froid. Isolé pour être remplacé en test.
public protocol MotionStatePersisting: Sendable {
    func load() -> [MotionState]
    func save(_ states: [MotionState])
}

/// Le mode de déplacement des autres, cache d'abord (#18742) : ce qui a été servi se montre tout de suite, la socket et
/// l'instantané REST le corrigent ensuite. Un `motion:updated` REMPLACE l'état tenu (jamais de fusion) — et l'efface
/// quand son mode est inconnu de ce client —, `motion:cleared` l'efface, l'instantané fait foi, et un état dont
/// `expiresAt` est passé ne s'affiche plus — ni au rechargement du cache, qui l'écarte aussi au repos.
@MainActor
public final class MotionStateStore: ObservableObject {

    public static let shared = MotionStateStore(persistence: UserDefaultsMotionStatePersistence())

    @Published public private(set) var states: [String: MotionState]

    private let persistence: MotionStatePersisting
    private let now: () -> Date

    nonisolated deinit {}

    public init(persistence: MotionStatePersisting, now: @escaping () -> Date = { Date() }) {
        self.persistence = persistence
        self.now = now
        let loaded = persistence.load()
        let live = Self.live(loaded, at: now())
        self.states = live
        if live.count != loaded.count { persistence.save(Array(live.values)) }
    }

    /// L'état servi pour une personne, `nil` sans état, passé `expiresAt`, ou quand elle ne me le partage pas.
    public func state(for userId: String) -> MotionState? {
        guard let state = states[userId], !state.isExpired(at: now()) else { return nil }
        return state
    }

    /// `motion:updated` : l'état reçu remplace celui qu'on tient ; un mode inconnu (`state == nil`) l'efface.
    public func apply(_ event: MotionUpdated) {
        let next = event.state.flatMap { $0.isExpired(at: now()) ? nil : $0 }
        guard states[event.userId] != next else { return }
        commit { $0[event.userId] = next }
    }

    /// `motion:cleared` : l'état s'efface.
    public func apply(_ event: MotionCleared) {
        guard states[event.userId] != nil else { return }
        commit { $0[event.userId] = nil }
    }

    /// L'instantané REST fait foi : ce qu'il ne porte plus n'est plus servi.
    public func reconcile(with snapshot: [MotionState]) {
        let fresh = Self.live(snapshot, at: now())
        guard fresh != states else { return }
        commit { $0 = fresh }
    }

    /// Au changement de compte : rien ne survit au compte.
    public func reset() {
        guard !states.isEmpty else { return }
        commit { $0 = [:] }
    }

    private nonisolated static func live(_ states: [MotionState], at instant: Date) -> [String: MotionState] {
        Dictionary(
            states.filter { !$0.isExpired(at: instant) }.map { ($0.userId, $0) },
            uniquingKeysWith: { lhs, rhs in lhs.expiresAt >= rhs.expiresAt ? lhs : rhs }
        )
    }

    private func commit(_ change: (inout [String: MotionState]) -> Void) {
        var next = states
        change(&next)
        states = next
        persistence.save(Array(next.values))
    }
}

/// La persistance par défaut : un JSON dans `UserDefaults`. Seuls les états voyagent au repos — qui, quel mode, depuis
/// quand, jusqu'à quand — et l'expiré en sort au chargement.
public struct UserDefaultsMotionStatePersistence: MotionStatePersisting {
    private let key: String
    private let suiteName: String?

    public init(key: String = "me.meeshy.motion.states", suiteName: String? = nil) {
        self.key = key
        self.suiteName = suiteName
    }

    private var defaults: UserDefaults { suiteName.flatMap(UserDefaults.init(suiteName:)) ?? .standard }

    public func load() -> [MotionState] {
        guard let data = defaults.data(forKey: key) else { return [] }
        return (try? JSONDecoder().decode([MotionState].self, from: data)) ?? []
    }

    public func save(_ states: [MotionState]) {
        guard let data = try? JSONEncoder().encode(states) else { return }
        defaults.set(data, forKey: key)
    }
}
