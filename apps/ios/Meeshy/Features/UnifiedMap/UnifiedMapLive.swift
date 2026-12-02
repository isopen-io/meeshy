import Foundation
import MeeshySDK

/// Le magasin de densité, UN par compte connecté (même règle que `SharedLocationsLiveHolder`) : un autre compte sur
/// le même appareil repart d'un magasin vide. `forget()` le vide à la déconnexion et après un blocage, qui change ce
/// que la passerelle sert.
enum UnifiedMapDensityStoreHolder {
    private static var current: (userId: String, store: UnifiedMapDensityStore)?

    static func store() -> UnifiedMapDensityStore {
        store(for: AuthManager.shared.currentUser?.id ?? "")
    }

    static func store(for userId: String) -> UnifiedMapDensityStore {
        if let current, current.userId == userId { return current.store }
        let store = UnifiedMapDensityStore()
        current = (userId, store)
        return store
    }

    static func forget() {
        current = nil
    }
}

extension UnifiedMapViewModel {
    /// La carte de production : le magasin des positions et la mémoire de densité du compte connecté, la position et
    /// le réseau de l'appareil.
    convenience init(entry: UnifiedMapEntry) {
        self.init(
            entry: entry,
            people: SharedLocationsMapViewModel(),
            density: UnifiedMapDensityLoader(store: UnifiedMapDensityStoreHolder.store()),
            location: NearbyLocationProvider.shared,
            network: NetworkMonitor.shared
        )
    }
}
