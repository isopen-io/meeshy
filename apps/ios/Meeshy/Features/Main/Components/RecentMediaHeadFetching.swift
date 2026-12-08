import Foundation
import Photos

/// **Ce que la grille des médias montre** (écran P2, #22445) : une puce fixe
/// (`RecentMediaFilter`) ou une collection de la pellicule, réunie par nom.
nonisolated enum RecentMediaScope: Hashable, Sendable {
    case filter(RecentMediaFilter)
    case collection(ComposerGalleryCollection)

    /// La collection choisie l'emporte : sa puce est celle qui est allumée.
    static func of(filter: RecentMediaFilter, collection: ComposerGalleryCollection?) -> Self {
        collection.map(Self.collection) ?? .filter(filter)
    }

    /// Plusieurs albums réunis en une liste : chaque média une seule fois,
    /// le plus récent d'abord, les médias sans date à la fin. La même loi sert
    /// la tête de la grille et les repères de la poignée : un repère désigne
    /// donc le rang que la grille montre.
    static func newestFirst<T>(_ lists: [[T]], id: (T) -> String, date: (T) -> Date?, limit: Int?) -> [T] {
        var seen = Set<String>()
        let unique = lists.joined().filter { seen.insert(id($0)).inserted }
        let sorted = unique.sorted { lhs, rhs in
            switch (date(lhs), date(rhs)) {
            case let (l?, r?) where l != r: return l > r
            case (.some, nil): return true
            case (nil, .some): return false
            default: return id(lhs) < id(rhs)
            }
        }
        return limit.map { Array(sorted.prefix($0)) } ?? sorted
    }
}

/// La lecture de la tête de photothèque, isolée pour être mesurable (#22104).
///
/// `nonisolated` et synchrone : elle est appelée depuis `readHead`, hors du
/// fil principal — c'est sur lui que `PHAsset.fetchAssets` gelait (+)
/// (hang MetricKit F1000D16, 0,4 s).
nonisolated protocol RecentMediaHeadFetching: Sendable {
    /// `false` pour un lecteur qui n'a pas de photothèque à observer.
    var observesLibraryChanges: Bool { get }
    func fetchHead(limit: Int) -> [PHAsset]
    /// La tête sous un filtre de la grille (`RecentMediaFilter`).
    func fetchHead(limit: Int, filter: RecentMediaFilter) -> [PHAsset]
    /// La tête d'une portée : un filtre, ou une collection de la pellicule.
    func fetchHead(limit: Int, scope: RecentMediaScope) -> [PHAsset]
    /// Une FENÊTRE de la portée qui commence au premier média créé avant
    /// `before` (le saut de la poignée de la Galerie, #22445) ; `nil`, la tête.
    /// Jamais plus de `limit` médias : la grille garde son plafond.
    func fetchHead(limit: Int, scope: RecentMediaScope, before: Date?) -> [PHAsset]
}

nonisolated extension RecentMediaHeadFetching {
    func fetchHead(limit: Int, filter: RecentMediaFilter) -> [PHAsset] {
        let head = fetchHead(limit: limit)
        guard filter != .all else { return head }
        return head.filter { filter.admits(mediaType: $0.mediaType, isFavorite: $0.isFavorite) }
    }

    func fetchHead(limit: Int, scope: RecentMediaScope) -> [PHAsset] {
        guard case .filter(let filter) = scope else { return [] }
        return fetchHead(limit: limit, filter: filter)
    }

    func fetchHead(limit: Int, scope: RecentMediaScope, before: Date?) -> [PHAsset] {
        let head = fetchHead(limit: limit, scope: scope)
        guard let before else { return head }
        return head.filter { ($0.creationDate ?? .distantFuture) < before }
    }
}

nonisolated struct PhotoKitRecentMediaHeadFetcher: RecentMediaHeadFetching {
    var observesLibraryChanges: Bool { true }

    func fetchHead(limit: Int) -> [PHAsset] {
        fetchHead(limit: limit, filter: .all)
    }

    func fetchHead(limit: Int, filter: RecentMediaFilter) -> [PHAsset] {
        Self.assets(in: .filter(filter), limit: limit, before: nil)
    }

    func fetchHead(limit: Int, scope: RecentMediaScope) -> [PHAsset] {
        Self.assets(in: scope, limit: limit, before: nil)
    }

    func fetchHead(limit: Int, scope: RecentMediaScope, before: Date?) -> [PHAsset] {
        Self.assets(in: scope, limit: limit, before: before)
    }

    /// Les `limit` médias d'une portée les plus récents (créés avant `before`
    /// s'il est donné). La borne est dans la requête : PhotoKit ne crée que
    /// les `PHAsset` rendus, quelle que soit la taille de la photothèque.
    static func assets(in scope: RecentMediaScope, limit: Int, before: Date?) -> [PHAsset] {
        switch scope {
        case .filter(let filter):
            return enumerate(PHAsset.fetchAssets(with: options(filter.predicate, limit: limit, before: before)))
        case .collection(let collection):
            var lists: [[PHAsset]] = []
            albums(of: collection).enumerateObjects { album, _, _ in
                let options = options(RecentMediaFilter.all.predicate, limit: limit, before: before)
                lists.append(enumerate(PHAsset.fetchAssets(in: album, options: options)))
            }
            return RecentMediaScope.newestFirst(lists, id: \.localIdentifier, date: \.creationDate, limit: limit)
        }
    }

    static func albums(of collection: ComposerGalleryCollection) -> PHFetchResult<PHAssetCollection> {
        PHAssetCollection.fetchAssetCollections(withLocalIdentifiers: collection.identifiers, options: nil)
    }

    /// `limit` 0 : la requête reste PARESSEUSE (`PHFetchResult` indexé, aucun
    /// `PHAsset` créé avant qu'on lise un rang) — c'est ce que l'index de la
    /// Galerie échantillonne.
    static func options(_ predicate: NSPredicate, limit: Int, before: Date? = nil) -> PHFetchOptions {
        let options = PHFetchOptions()
        options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
        options.fetchLimit = limit
        options.predicate = before.map {
            NSCompoundPredicate(andPredicateWithSubpredicates: [predicate, NSPredicate(format: "creationDate < %@", $0 as NSDate)])
        } ?? predicate
        return options
    }

    private static func enumerate(_ result: PHFetchResult<PHAsset>) -> [PHAsset] {
        var fetched: [PHAsset] = []
        fetched.reserveCapacity(result.count)
        result.enumerateObjects { asset, _, _ in fetched.append(asset) }
        return fetched
    }
}
