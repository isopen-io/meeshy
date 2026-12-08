import Foundation

/// Un album de la pellicule tel que PhotoKit le sert : son identifiant, son
/// titre, ses photos et vidéos.
nonisolated struct ComposerGalleryAlbum: Equatable, Sendable {
    let id: String
    let title: String?
    let count: Int
}

/// **Une collection de la Galerie** (écran P2, #22445) : les albums qui
/// portent le même nom n'en font qu'une — « Vacances » sur l'appareil, dans
/// iCloud et en album partagé s'ouvrent ensemble, derrière une seule puce.
nonisolated struct ComposerGalleryCollection: Hashable, Sendable {
    let title: String
    let identifiers: [String]

    static let chipPrefix = "album:"

    /// La puce de la collection, distincte des puces fixes de `RecentMediaFilter`.
    var chipId: String { Self.chipPrefix + Self.key(title) }

    /// Deux noms identiques à la casse, aux accents et aux espaces près —
    /// en bordure comme à l'intérieur (« Mes  vacances » = « Mes vacances »).
    static func key(_ title: String) -> String {
        title.split(whereSeparator: \.isWhitespace).joined(separator: " ")
            .folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
    }

    /// Les albums réunis par nom, dans l'ordre de la pellicule et sous la
    /// première graphie rencontrée. Un album sans nom ou sans média n'a pas de puce.
    static func merge(_ albums: [ComposerGalleryAlbum]) -> [ComposerGalleryCollection] {
        let named = albums.compactMap { album -> (key: String, title: String, id: String)? in
            guard album.count > 0, let title = album.title?.trimmingCharacters(in: .whitespacesAndNewlines),
                  !title.isEmpty else { return nil }
            return (key(title), title, album.id)
        }
        let order = named.map(\.key).reduce(into: [String]()) { keys, key in
            if !keys.contains(key) { keys.append(key) }
        }
        let grouped = Dictionary(grouping: named, by: \.key)
        return order.compactMap { key in
            grouped[key].flatMap { group in
                group.first.map { ComposerGalleryCollection(title: $0.title, identifiers: group.map(\.id)) }
            }
        }
    }

    static func chosen(chipId: String, among collections: [ComposerGalleryCollection]) -> ComposerGalleryCollection? {
        collections.first { $0.chipId == chipId }
    }
}
