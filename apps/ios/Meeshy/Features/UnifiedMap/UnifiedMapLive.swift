import Foundation
import MeeshySDK

/// Les mémoires de session de la carte, UN jeu par compte connecté (même règle que `SharedLocationsLiveHolder`) : un
/// autre compte sur le même appareil repart de magasins vides. `forget()` les vide à la déconnexion et après un
/// blocage, qui change ce que la passerelle sert.
enum UnifiedMapDensityStoreHolder {
    private struct Stores {
        let userId: String
        let density = UnifiedMapDensityStore()
        let publications = UnifiedMapPublicationsStore()
    }

    private static var current: Stores?

    static func store() -> UnifiedMapDensityStore {
        store(for: AuthManager.shared.currentUser?.id ?? "")
    }

    static func store(for userId: String) -> UnifiedMapDensityStore {
        stores(for: userId).density
    }

    static func publications() -> UnifiedMapPublicationsStore {
        publications(for: AuthManager.shared.currentUser?.id ?? "")
    }

    static func publications(for userId: String) -> UnifiedMapPublicationsStore {
        stores(for: userId).publications
    }

    static func forget() {
        current = nil
    }

    private static func stores(for userId: String) -> Stores {
        if let current, current.userId == userId { return current }
        let stores = Stores(userId: userId)
        current = stores
        return stores
    }
}

extension UnifiedMapViewModel {
    /// La carte de production : le magasin des positions et les mémoires de session du compte connecté, la position et
    /// le réseau de l'appareil.
    convenience init(entry: UnifiedMapEntry) {
        self.init(
            entry: entry,
            people: SharedLocationsMapViewModel(),
            density: UnifiedMapDensityLoader(store: UnifiedMapDensityStoreHolder.store()),
            publications: UnifiedMapPublicationsLoader(store: UnifiedMapDensityStoreHolder.publications()),
            zonePublications: UnifiedMapPublicationsLoader(store: UnifiedMapDensityStoreHolder.publications()),
            location: NearbyLocationProvider.shared,
            network: NetworkMonitor.shared
        )
    }
}
