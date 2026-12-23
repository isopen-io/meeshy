import Foundation

/// **L'inventaire des caches de médias sur disque** (#25945) : la seule liste que
/// parcourent la mesure, la purge, l'éviction et la déconnexion. Un store oublié ici
/// survivrait à « vider le cache » et passerait au compte suivant ;
/// `CachePurgeDocumentsTests` le confronte aux propriétés déclarées.
extension CacheCoordinator {

    nonisolated public func mediaStores(for kind: CacheMediaKind) -> [DiskCacheStore] {
        switch kind {
        case .images: [images, thumbnails]
        case .videos: [video]
        case .audio: [audio]
        case .documents: [documents]
        }
    }

    nonisolated public var allMediaStores: [DiskCacheStore] { CacheMediaKind.allCases.flatMap(mediaStores(for:)) }

    /// Octets occupés sur le disque par tous les médias.
    nonisolated public func mediaDiskBytes() async -> Int {
        var total = 0
        for store in allMediaStores { total += await store.estimatedDiskBytes() }
        return total
    }
}
