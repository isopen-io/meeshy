import Foundation

extension CacheCoordinator {
    /// Chaque écriture d'une charge qui porte des personnes les apprend au cache des personnes (#23237).
    static func knownPeopleFeed<Value: KnownPeopleCarrying>() -> @Sendable ([Value]) -> Void {
        { KnownPeopleCache.shared.remember($0) }
    }
}
