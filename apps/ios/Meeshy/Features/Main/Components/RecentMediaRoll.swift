import Foundation
import Photos

/// **Toute la pellicule d'une portée** (#25155), du plus récent au plus ancien,
/// sans plafond : une requête PhotoKit PARESSEUSE (`PHFetchResult` indexé) ne
/// crée un `PHAsset` qu'au rang que la grille lit. Les albums réunis par nom
/// sont fusionnés en liste (`RecentMediaScope.newestFirst`), comme les lecteurs
/// de test.
nonisolated struct RecentMediaRoll: RandomAccessCollection {
    private enum Storage {
        case lazy(PHFetchResult<PHAsset>)
        case list([PHAsset])
    }

    private let storage: Storage

    static let empty = RecentMediaRoll([])

    init(_ result: PHFetchResult<PHAsset>) {
        storage = .lazy(result)
    }

    init(_ list: [PHAsset]) {
        storage = .list(list)
    }

    var startIndex: Int { 0 }

    var endIndex: Int {
        switch storage {
        case .lazy(let result): return result.count
        case .list(let list): return list.count
        }
    }

    subscript(rank: Int) -> PHAsset {
        switch storage {
        case .lazy(let result): return result.object(at: rank)
        case .list(let list): return list[rank]
        }
    }

    /// Même compte et mêmes médias aux rangs que compare la loi : une
    /// revalidation qui rend la même pellicule ne republie rien.
    func carriesSameMedia(as other: RecentMediaRoll) -> Bool {
        count == other.count && RecentMediaRollLaw.comparedRanks(count: count).allSatisfy {
            self[$0].localIdentifier == other[$0].localIdentifier
        }
    }

    /// Un média de la pellicule par son identifiant, sans parcourir les rangs.
    func asset(withId id: String) -> PHAsset? {
        switch storage {
        case .lazy(let result):
            guard let asset = PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).firstObject,
                  result.contains(asset) else { return nil }
            return asset
        case .list(let list):
            return list.first { $0.localIdentifier == id }
        }
    }

    /// Le rang où se pose un saut de la poignée : le premier média créé avant
    /// la fin du mois tiré, trouvé par dichotomie (`RecentMediaRollLaw`).
    func landing(for jump: RecentMediaJump) -> Int? {
        RecentMediaRollLaw.landing(count: count, before: jump.end) { self[$0].creationDate }
    }
}

extension PhotoKitRecentMediaHeadFetcher {
    /// La pellicule d'une portée : une puce fixe ou un album seul restent
    /// paresseux ; plusieurs albums de même nom se fusionnent, chaque média une fois.
    static func roll(in scope: RecentMediaScope) -> RecentMediaRoll {
        let everything = RecentMediaFilter.all.predicate
        switch scope {
        case .filter(let filter):
            return RecentMediaRoll(PHAsset.fetchAssets(with: options(filter.predicate, limit: 0)))
        case .collection(let collection):
            var results: [PHFetchResult<PHAsset>] = []
            albums(of: collection).enumerateObjects { album, _, _ in
                results.append(PHAsset.fetchAssets(in: album, options: options(everything, limit: 0)))
            }
            guard results.count > 1 else { return results.first.map(RecentMediaRoll.init) ?? .empty }
            let lists = results.map { result in result.objects(at: IndexSet(integersIn: 0..<result.count)) }
            return RecentMediaRoll(RecentMediaScope.newestFirst(lists, id: \.localIdentifier, date: \.creationDate, limit: nil))
        }
    }
}
