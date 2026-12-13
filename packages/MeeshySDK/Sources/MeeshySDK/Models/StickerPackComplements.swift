import Foundation

/// **Les stickers d'UN pack de créateur qui complètent une moitié ouverte**
/// (#22861) — le slug du pack, et les clés de ses compléments dans l'ordre où
/// la table des combinaisons les propose.
public struct StickerPackComplements: Equatable, Sendable {
    public let slug: String
    public let keys: [String]

    public init(slug: String, keys: [String]) {
        self.slug = slug
        self.keys = keys
    }

    /// Les stickers du pack, ses compléments d'abord, dans l'ordre de la table ;
    /// les autres suivent dans l'ordre du pack. Une clé que le pack ne porte
    /// pas, ou qu'il porte deux fois dans la liste, ne déplace rien de plus.
    public func leading(_ items: [StickerPackItem]) -> [StickerPackItem] {
        let wanted = keys.reduce(into: [String]()) { unique, key in
            if !unique.contains(key) { unique.append(key) }
        }
        let complements = wanted.compactMap { key in items.first { $0.key == key } }
        let rest = items.filter { !wanted.contains($0.key) }
        return complements + rest
    }
}
