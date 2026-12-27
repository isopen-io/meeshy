import Foundation

// MARK: - Chercher un pack dans une boutique longue (#26352)

/// **La recherche d'une boutique** : par le nom et la description d'un pack dans la langue du
/// lecteur, sans tenir compte des accents, de la casse ni de la chasse. Elle ne s'offre qu'au-delà
/// de douze packs, et ne change jamais l'ordre servi.
public enum PackShopSearch {
    /// Jusqu'à douze packs, la boutique se parcourt d'un regard : pas de champ, donc pas de filtre.
    public static let longListThreshold = 12

    public static func isOffered(packCount: Int) -> Bool {
        packCount > longListThreshold
    }

    /// Ce que la boutique montre : tout quand la recherche ne s'offre pas ou que la requête est vide,
    /// sinon les packs où chaque mot de la requête se retrouve, dans l'ordre servi.
    public static func shown<Item>(_ items: [Item], query: String, language: String,
                                   pack: (Item) -> ShopPack) -> [Item] {
        guard isOffered(packCount: items.count) else { return items }
        let sought = words(of: query)
        guard !sought.isEmpty else { return items }
        return items.filter { answers(pack($0), to: sought, language: language) }
    }

    public static func matches(_ pack: ShopPack, query: String, language: String) -> Bool {
        answers(pack, to: words(of: query), language: language)
    }

    static func folded(_ text: String) -> String {
        text.folding(options: [.diacriticInsensitive, .caseInsensitive, .widthInsensitive], locale: nil)
    }

    private static func words(of query: String) -> [String] {
        folded(query).split(whereSeparator: { $0.isWhitespace }).map { String($0) }
    }

    private static func answers(_ pack: ShopPack, to sought: [String], language: String) -> Bool {
        let read = folded(pack.localizedName(language: language) + " " + pack.localizedDescription(language: language))
        return sought.allSatisfy { read.contains($0) }
    }
}
