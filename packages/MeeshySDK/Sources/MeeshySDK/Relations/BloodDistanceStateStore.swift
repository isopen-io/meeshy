import Combine
import Foundation

/// Où la distance de mes Sangs survit à un démarrage à froid. Isolé pour être remplacé en test.
public protocol BloodDistancePersisting: Sendable {
    func load() -> [BloodDistanceState]
    func save(_ states: [BloodDistanceState])
}

/// La distance de mes Sangs, cache d'abord (#18752) : ce qui a été servi se montre tout de suite, la socket et
/// l'instantané REST le corrigent ensuite. Un `blood-distance:updated` REMPLACE l'état tenu (jamais de fusion) — et
/// l'efface quand il est illisible (palier inconnu) —, `blood-distance:cleared` l'efface, l'instantané fait foi, et un
/// état dont `expiresAt` est passé ne s'affiche plus — ni au rechargement du cache, qui l'écarte aussi au repos.
@MainActor
public final class BloodDistanceStateStore: ObservableObject {

    public static let shared = BloodDistanceStateStore(persistence: UserDefaultsBloodDistancePersistence())

    @Published public private(set) var states: [String: BloodDistanceState]

    private let persistence: BloodDistancePersisting
    private let now: () -> Date

    nonisolated deinit {}

    public init(persistence: BloodDistancePersisting, now: @escaping () -> Date = { Date() }) {
        self.persistence = persistence
        self.now = now
        let loaded = persistence.load()
        let live = Self.live(loaded, at: now())
        self.states = live
        if live.count != loaded.count { persistence.save(Array(live.values)) }
    }

    /// La distance servie jusqu'à une personne, `nil` sans état ou passé `expiresAt`.
    public func state(for userId: String) -> BloodDistanceState? {
        guard let state = states[userId], !state.isExpired(at: now()) else { return nil }
        return state
    }

    /// `blood-distance:updated` : l'état reçu remplace celui qu'on tient ; un état illisible (`state == nil`) l'efface.
    public func apply(_ event: BloodDistanceUpdated) {
        let next = event.state.flatMap { $0.isExpired(at: now()) ? nil : $0 }
        guard states[event.userId] != next else { return }
        commit { $0[event.userId] = next }
    }

    /// `blood-distance:cleared` : l'état s'efface.
    public func apply(_ event: BloodDistanceCleared) {
        guard states[event.userId] != nil else { return }
        commit { $0[event.userId] = nil }
    }

    /// L'instantané REST fait foi : ce qu'il ne porte plus n'est plus servi.
    public func reconcile(with snapshot: [BloodDistanceState]) {
        let fresh = Self.live(snapshot, at: now())
        guard fresh != states else { return }
        commit { $0 = fresh }
    }

    /// Au changement de compte : rien ne survit au compte.
    public func reset() {
        guard !states.isEmpty else { return }
        commit { $0 = [:] }
    }

    private nonisolated static func live(_ states: [BloodDistanceState], at instant: Date) -> [String: BloodDistanceState] {
        Dictionary(
            states.filter { !$0.isExpired(at: instant) }.map { ($0.userId, $0) },
            uniquingKeysWith: { lhs, rhs in lhs.expiresAt >= rhs.expiresAt ? lhs : rhs }
        )
    }

    private func commit(_ change: (inout [String: BloodDistanceState]) -> Void) {
        var next = states
        change(&next)
        states = next
        persistence.save(Array(next.values))
    }
}

/// La persistance par défaut : un JSON dans `UserDefaults`. Seuls les états servis voyagent au repos — qui, la distance
/// déjà arrondie, quand, jusqu'à quand ; jamais une coordonnée — et l'expiré en sort au chargement.
public struct UserDefaultsBloodDistancePersistence: BloodDistancePersisting {
    private let key: String
    private let suiteName: String?

    public init(key: String = "me.meeshy.bloodDistance.states", suiteName: String? = nil) {
        self.key = key
        self.suiteName = suiteName
    }

    private var defaults: UserDefaults { suiteName.flatMap(UserDefaults.init(suiteName:)) ?? .standard }

    public func load() -> [BloodDistanceState] {
        guard let data = defaults.data(forKey: key) else { return [] }
        return (try? JSONDecoder().decode([BloodDistanceState].self, from: data)) ?? []
    }

    public func save(_ states: [BloodDistanceState]) {
        guard let data = try? JSONEncoder().encode(states) else { return }
        defaults.set(data, forKey: key)
    }
}
