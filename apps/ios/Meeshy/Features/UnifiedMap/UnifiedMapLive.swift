import Foundation
import MeeshySDK

/// Les mémoires de session de la carte, UN jeu par compte connecté (même règle que `SharedLocationsLiveHolder`) : un
/// autre compte sur le même appareil repart de magasins vides. `forget()` les vide à la déconnexion et après un
/// blocage, qui change ce que la passerelle sert.
enum UnifiedMapDensityStoreHolder {
    private struct Stores {
        let userId: String
        /// Les personnes bloquées quand la mémoire s'est ouverte : un nouveau blocage change ce que la passerelle sert.
        let blocked: Set<String>
        let density = UnifiedMapDensityStore()
        let publications = UnifiedMapPublicationsStore()
    }

    private static var current: Stores?

    static func store() -> UnifiedMapDensityStore {
        store(for: AuthManager.shared.currentUser?.id ?? "", blocked: BlockService.shared.blockedUserIds)
    }

    static func store(for userId: String, blocked: Set<String> = []) -> UnifiedMapDensityStore {
        stores(for: userId, blocked: blocked).density
    }

    static func publications() -> UnifiedMapPublicationsStore {
        publications(for: AuthManager.shared.currentUser?.id ?? "", blocked: BlockService.shared.blockedUserIds)
    }

    static func publications(for userId: String, blocked: Set<String> = []) -> UnifiedMapPublicationsStore {
        stores(for: userId, blocked: blocked).publications
    }

    static func forget() {
        current = nil
    }

    /// Le même compte et aucun blocage neuf : la mémoire sert. Un blocage neuf (#21407) la vide, quel que soit le chemin
    /// qui l'a posé (profil, aperçu d'ami, conversation).
    private static func stores(for userId: String, blocked: Set<String>) -> Stores {
        if let current, current.userId == userId, blocked.isSubset(of: current.blocked) { return current }
        let stores = Stores(userId: userId, blocked: blocked)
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
            people: SharedLocationsMapViewModel(people: UnifiedMapConfiguredPeople.live),
            density: UnifiedMapDensityLoader(store: UnifiedMapDensityStoreHolder.store()),
            publications: UnifiedMapPublicationsLoader(store: UnifiedMapDensityStoreHolder.publications()),
            zonePublications: UnifiedMapPublicationsLoader(store: UnifiedMapDensityStoreHolder.publications()),
            location: NearbyLocationProvider.shared,
            network: NetworkMonitor.shared
        )
    }
}
