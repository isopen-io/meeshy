import Combine
import Foundation

/// Où les fuseaux des autres survivent à un démarrage à froid. Isolé pour être remplacé en test.
public protocol LocalTimeStatePersisting: Sendable {
    func load() -> [LocalTimeState]
    func save(_ states: [LocalTimeState])
}

/// Les fuseaux des autres, cache d'abord (#18739) : un dictionnaire `userId → timeZone`. Ce qui a été servi se montre
/// tout de suite ; la socket et l'instantané REST le corrigent ensuite. `local-time:updated` REMPLACE ou AJOUTE l'entrée,
/// `local-time:cleared` la retire, l'instantané fait foi. Aucune expiration : un fuseau reste vrai tant qu'il n'est pas
/// remplacé ou retiré.
@MainActor
public final class LocalTimeStateStore: ObservableObject {

    public static let shared = LocalTimeStateStore(persistence: UserDefaultsLocalTimeStatePersistence())

    @Published public private(set) var zones: [String: String]

    private let persistence: LocalTimeStatePersisting

    nonisolated deinit {}

    public init(persistence: LocalTimeStatePersisting) {
        self.persistence = persistence
        self.zones = Self.dictionary(persistence.load())
    }

    /// Le fuseau servi pour une personne, `nil` quand elle ne me le partage pas.
    public func timeZone(for userId: String) -> String? {
        zones[userId]
    }

    /// `local-time:updated` : le fuseau reçu remplace celui qu'on tient.
    public func apply(_ event: LocalTimeUpdated) {
        guard zones[event.userId] != event.state.timeZone else { return }
        commit { $0[event.userId] = event.state.timeZone }
    }

    /// `local-time:cleared` : l'entrée s'efface.
    public func apply(_ event: LocalTimeCleared) {
        guard zones[event.userId] != nil else { return }
        commit { $0[event.userId] = nil }
    }

    /// L'instantané REST fait foi : ce qu'il ne porte plus n'est plus servi.
    public func reconcile(with snapshot: [LocalTimeState]) {
        let fresh = Self.dictionary(snapshot)
        guard fresh != zones else { return }
        commit { $0 = fresh }
    }

    /// Au changement de compte : rien ne survit au compte.
    public func reset() {
        guard !zones.isEmpty else { return }
        commit { $0 = [:] }
    }

    private nonisolated static func dictionary(_ states: [LocalTimeState]) -> [String: String] {
        Dictionary(states.map { ($0.userId, $0.timeZone) }, uniquingKeysWith: { _, last in last })
    }

    private func commit(_ change: (inout [String: String]) -> Void) {
        var next = zones
        change(&next)
        zones = next
        persistence.save(next.map { LocalTimeState(userId: $0.key, timeZone: $0.value) })
    }
}

/// La persistance par défaut : un JSON dans `UserDefaults`. Seuls les couples (personne, fuseau) voyagent au repos.
public struct UserDefaultsLocalTimeStatePersistence: LocalTimeStatePersisting {
    private let key: String
    private let suiteName: String?

    public init(key: String = "me.meeshy.localTime.states", suiteName: String? = nil) {
        self.key = key
        self.suiteName = suiteName
    }

    private var defaults: UserDefaults { suiteName.flatMap(UserDefaults.init(suiteName:)) ?? .standard }

    public func load() -> [LocalTimeState] {
        guard let data = defaults.data(forKey: key) else { return [] }
        return (try? JSONDecoder().decode([LocalTimeState].self, from: data)) ?? []
    }

    public func save(_ states: [LocalTimeState]) {
        guard let data = try? JSONEncoder().encode(states) else { return }
        defaults.set(data, forKey: key)
    }
}
