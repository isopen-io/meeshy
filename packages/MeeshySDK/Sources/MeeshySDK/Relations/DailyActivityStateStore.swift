import Combine
import Foundation

/// Où les pas du jour des autres survivent à un démarrage à froid. Isolé pour être remplacé en test.
public protocol DailyActivityStatePersisting: Sendable {
    func load() -> [DailyActivityState]
    func save(_ states: [DailyActivityState])
}

/// Les pas du jour de mes Sangs, cache d'abord (#18750) : ce qui a été servi se montre tout de suite, la socket et
/// l'instantané REST le corrigent ensuite. Un `activity:updated` REMPLACE l'état tenu (jamais de fusion) — et l'efface
/// quand il est illisible —, `activity:cleared` l'efface, l'instantané fait foi, et un état dont `expiresAt` est passé
/// ne s'affiche plus — ni au rechargement du cache, qui l'écarte aussi au repos.
@MainActor
public final class DailyActivityStateStore: ObservableObject {

    public static let shared = DailyActivityStateStore(persistence: FileDailyActivityStatePersistence())

    @Published public private(set) var states: [String: DailyActivityState]

    private let persistence: DailyActivityStatePersisting
    private let now: () -> Date

    nonisolated deinit {}

    public init(persistence: DailyActivityStatePersisting, now: @escaping () -> Date = { Date() }) {
        self.persistence = persistence
        self.now = now
        let loaded = persistence.load()
        let live = Self.live(loaded, at: now())
        self.states = live
        if live.count != loaded.count { persistence.save(Array(live.values)) }
    }

    /// L'état servi pour une personne, `nil` sans état ou passé `expiresAt`.
    public func state(for userId: String) -> DailyActivityState? {
        guard let state = states[userId], !state.isExpired(at: now()) else { return nil }
        return state
    }

    /// `activity:updated` : l'état reçu remplace celui qu'on tient ; un état illisible (`state == nil`) l'efface.
    public func apply(_ event: DailyActivityUpdated) {
        let next = event.state.flatMap { $0.isExpired(at: now()) ? nil : $0 }
        guard states[event.userId] != next else { return }
        commit { $0[event.userId] = next }
    }

    /// `activity:cleared` : l'état s'efface.
    public func clear(userId: String) {
        guard states[userId] != nil else { return }
        commit { $0[userId] = nil }
    }

    /// L'instantané REST fait foi : ce qu'il ne porte plus n'est plus servi.
    public func reconcile(with snapshot: [DailyActivityState]) {
        let fresh = Self.live(snapshot, at: now())
        guard fresh != states else { return }
        commit { $0 = fresh }
    }

    /// Au changement de compte : rien ne survit au compte.
    public func reset() {
        guard !states.isEmpty else { return }
        commit { $0 = [:] }
    }

    private nonisolated static func live(_ states: [DailyActivityState], at instant: Date) -> [String: DailyActivityState] {
        Dictionary(
            states.filter { !$0.isExpired(at: instant) }.map { ($0.userId, $0) },
            uniquingKeysWith: { lhs, rhs in lhs.updatedAt >= rhs.updatedAt ? lhs : rhs }
        )
    }

    private func commit(_ change: (inout [String: DailyActivityState]) -> Void) {
        var next = states
        change(&next)
        states = next
        persistence.save(Array(next.values))
    }
}

/// La persistance par défaut : un JSON dans `Application Support`, EXCLU de la sauvegarde iCloud (règle 5.1.3(ii)
/// d'Apple : aucune donnée de santé dans iCloud) et protégé jusqu'au premier déverrouillage. Seuls les états servis
/// voyagent au repos, et l'expiré en sort au chargement.
public struct FileDailyActivityStatePersistence: DailyActivityStatePersisting {
    private let fileName: String
    private let directory: URL?

    public init(fileName: String = "me.meeshy.activity.states.json", directory: URL? = nil) {
        self.fileName = fileName
        self.directory = directory
    }

    private var fileURL: URL? {
        let base = directory ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
        return base?.appendingPathComponent(fileName, isDirectory: false)
    }

    public func load() -> [DailyActivityState] {
        guard let url = fileURL, let data = try? Data(contentsOf: url) else { return [] }
        return (try? JSONDecoder().decode([DailyActivityState].self, from: data)) ?? []
    }

    public func save(_ states: [DailyActivityState]) {
        guard let url = fileURL else { return }
        guard !states.isEmpty else {
            try? FileManager.default.removeItem(at: url)
            return
        }
        guard let data = try? JSONEncoder().encode(states) else { return }
        try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        guard (try? data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])) != nil else { return }
        var excluded = URLResourceValues()
        excluded.isExcludedFromBackup = true
        var target = url
        try? target.setResourceValues(excluded)
    }

    /// La sauvegarde iCloud ignore-t-elle ce fichier ? (Témoin de la règle 5.1.3(ii).)
    public var isExcludedFromBackup: Bool {
        guard let url = fileURL else { return false }
        return (try? url.resourceValues(forKeys: [.isExcludedFromBackupKey]))?.isExcludedFromBackup == true
    }
}
