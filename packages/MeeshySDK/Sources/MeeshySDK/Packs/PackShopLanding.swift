import Foundation

// MARK: - Ce sur quoi la Boutique s'ouvre (#26352)

/// **La porte par laquelle on entre dans la Boutique** : sans rien nommer (les Réglages, « Plus de
/// stickers »), en nommant un domaine, ou en nommant un pack à mettre en avant.
public struct PackShopDoor: Equatable, Sendable {
    public let domain: PackDomain?
    public let pack: String?

    public init(domain: PackDomain? = nil, pack: String? = nil) {
        self.domain = domain
        self.pack = pack
    }
}

/// **Ce que la page « Catalogue » montre**, décidé par l'annuaire des créateurs que la vitrine sert.
///
/// Un seul créateur : ses boutiques paraissent dans la page, sans liste de créateurs ni fiche entre
/// les deux. Aucun ou plusieurs : la liste des créateurs. La règle ne connaît aucun nom de créateur :
/// la liste revient d'elle-même dès qu'un second créateur signe un pack.
public enum PackShopLanding: Equatable, Sendable {
    /// Rien n'a encore été lu et rien n'est en cache : le squelette.
    case loading
    /// La première lecture a échoué sans rien en cache : le dire et offrir de réessayer.
    case unavailable
    case creators([PublisherDirectoryEntry])
    /// Les boutiques du seul créateur, ouvertes sur l'une d'elles.
    case creatorShops(PublisherDirectoryEntry, opening: PublisherShopKind)
    /// La vitrine filtrée par domaine, telle que la porte la demandait déjà.
    case vitrine

    /// Les boutiques qu'une porte de domaine ouvre chez le seul créateur. Décorations et achievements
    /// gardent leur vitrine : les cadres du jeu y ont leurs onglets d'usage.
    public static let shopsOpenedByDomain: Set<PublisherShopKind> = [.stickers]

    /// La porte dépend-elle de l'annuaire des créateurs ? Sinon la vitrine s'ouvre sans l'attendre.
    public static func readsCreators(_ door: PackShopDoor) -> Bool {
        guard door.pack == nil else { return false }
        guard let domain = door.domain else { return true }
        guard let shop = PublisherShopKind.of(domain) else { return false }
        return shopsOpenedByDomain.contains(shop)
    }

    public static func resolve(door: PackShopDoor, state: PackShopState, loadFailed: Bool) -> PackShopLanding {
        guard readsCreators(door) else { return .vitrine }
        guard state.sections != nil else { return loadFailed ? .unavailable : .loading }
        let creators = PublisherDirectory.entries(in: state)
        let named = door.domain.flatMap { PublisherShopKind.of($0) }
        guard creators.count == 1, let only = creators.first, let opening = named ?? only.shops.first,
              only.shops.contains(opening) else {
            return named == nil ? .creators(creators) : .vitrine
        }
        return .creatorShops(only, opening: opening)
    }
}
