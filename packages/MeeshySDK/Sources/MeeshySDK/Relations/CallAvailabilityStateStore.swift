import Combine
import Foundation

/// Où le statut « dispo pour un appel » des autres survit à un démarrage à froid. Isolé pour être remplacé en test.
public protocol CallAvailabilityStatePersisting: Sendable {
    func load() -> [CallAvailabilityState]
    func save(_ states: [CallAvailabilityState])
}

/// « Dispo pour un appel » de mes Amis, cache d'abord (#18743) : ce qui a été servi se montre tout de suite, la socket
/// et l'instantané REST le corrigent ensuite. Un `call-availability:updated` REMPLACE l'état tenu (jamais de fusion) —
/// et l'efface quand il est illisible —, `call-availability:cleared` l'efface, l'instantané fait foi, et un statut dont
/// `until` est passé ne s'affiche plus — ni au rechargement du cache, qui l'écarte aussi au repos.
@MainActor
public final class CallAvailabilityStateStore: ObservableObject {

    public static let shared = CallAvailabilityStateStore(persistence: UserDefaultsCallAvailabilityStatePersistence())

    @Published public private(set) var states: [String: CallAvailabilityState]

    private let persistence: CallAvailabilityStatePersisting
    private let now: () -> Date

    nonisolated deinit {}

    public init(persistence: CallAvailabilityStatePersisting, now: @escaping () -> Date = { Date() }) {
        self.persistence = persistence
        self.now = now
        let loaded = persistence.load()
        let live = Self.live(loaded, at: now())
        self.states = live
        if live.count != loaded.count { persistence.save(Array(live.values)) }
    }

    /// Le statut servi pour une personne, `nil` sans statut ou passé `until`.
    public func state(for userId: String) -> CallAvailabilityState? {
        guard let state = states[userId], !state.isExpired(at: now()) else { return nil }
        return state
    }

    /// `call-availability:updated` : le statut reçu remplace celui qu'on tient ; un statut illisible l'efface.
    public func apply(_ event: CallAvailabilityUpdated) {
        let next = event.state.flatMap { $0.isExpired(at: now()) ? nil : $0 }
        guard states[event.userId] != next else { return }
        commit { $0[event.userId] = next }
    }

    /// `call-availability:cleared`, ou la fin poussée (`call_availability_ended`) : le statut s'efface.
    public func clear(userId: String) {
        guard states[userId] != nil else { return }
        commit { $0[userId] = nil }
    }

    /// L'instantané REST fait foi : ce qu'il ne porte plus n'est plus servi.
    public func reconcile(with snapshot: [CallAvailabilityState]) {
        let fresh = Self.live(snapshot, at: now())
        guard fresh != states else { return }
        commit { $0 = fresh }
    }

    /// Au changement de compte : rien ne survit au compte.
    public func reset() {
        guard !states.isEmpty else { return }
        commit { $0 = [:] }
    }

    private nonisolated static func live(_ states: [CallAvailabilityState], at instant: Date) -> [String: CallAvailabilityState] {
        Dictionary(
            states.filter { !$0.isExpired(at: instant) }.map { ($0.userId, $0) },
            uniquingKeysWith: { lhs, rhs in lhs.until >= rhs.until ? lhs : rhs }
        )
    }

    private func commit(_ change: (inout [String: CallAvailabilityState]) -> Void) {
        var next = states
        change(&next)
        states = next
        persistence.save(Array(next.values))
    }
}

/// La persistance par défaut : un JSON dans `UserDefaults`. Seuls les statuts voyagent au repos — qui, depuis quand,
/// jusqu'à quand —, et l'expiré en sort au chargement.
public struct UserDefaultsCallAvailabilityStatePersistence: CallAvailabilityStatePersisting {
    private let key: String
    private let suiteName: String?

    public init(key: String = "me.meeshy.callAvailability.states", suiteName: String? = nil) {
        self.key = key
        self.suiteName = suiteName
    }

    private var defaults: UserDefaults { suiteName.flatMap(UserDefaults.init(suiteName:)) ?? .standard }

    public func load() -> [CallAvailabilityState] {
        guard let data = defaults.data(forKey: key) else { return [] }
        return (try? JSONDecoder().decode([CallAvailabilityState].self, from: data)) ?? []
    }

    public func save(_ states: [CallAvailabilityState]) {
        guard !states.isEmpty else { return defaults.removeObject(forKey: key) }
        guard let data = try? JSONEncoder().encode(states) else { return }
        defaults.set(data, forKey: key)
    }
}
