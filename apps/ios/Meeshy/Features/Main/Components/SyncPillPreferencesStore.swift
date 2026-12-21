import Combine
import Foundation

/// **Les réglages de la pastille, tenus sur l'appareil** (#25336).
///
/// Local par nature : ils ne changent que ce que CET écran montre. Persistés en
/// JSON sous une clé unique ; une charge illisible rend les défauts plutôt que
/// de laisser la pastille muette.
@MainActor
final class SyncPillPreferencesStore: ObservableObject {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466) → double-free au démontage.
    nonisolated deinit {}

    static let shared = SyncPillPreferencesStore()

    nonisolated static let storageKey = "me.meeshy.syncPill.preferences"

    @Published private(set) var preferences: SyncPillPreferences

    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        self.preferences = Self.load(from: defaults)
    }

    func update(_ change: (inout SyncPillPreferences) -> Void) {
        var next = preferences
        change(&next)
        guard next != preferences else { return }
        preferences = next
        if let data = try? JSONEncoder().encode(next) {
            defaults.set(data, forKey: Self.storageKey)
        }
    }

    nonisolated static func load(from defaults: UserDefaults) -> SyncPillPreferences {
        guard let data = defaults.data(forKey: storageKey),
              let stored = try? JSONDecoder().decode(SyncPillPreferences.self, from: data) else {
            return .defaults
        }
        return stored
    }
}
