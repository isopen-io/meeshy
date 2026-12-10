import Foundation
import MeeshySDK
import MeeshyUI

/// **L'onglet Stickers du panneau d'ajout** (écran 11 de la planche de la
/// barre ; vue à plat, #23116) : les puces EN HAUT du panneau —
/// « Suggérés · Favoris · Récents · Normal · Instant · Duo » —, la vue unique
/// du SDK dessous. « Suggérés » sert ce que le texte en cours appelle, sinon ce
/// que le moment appelle (#23125) ; une puce vide est absente, jamais grisée.
nonisolated enum ComposerStickerShelf {
    /// Trois rangées : la section se lit d'un regard, le reste suit en dessous.
    static let suggestedLimit = 12

    /// Ce que le texte appelle : des Mee et des stickers du catalogue Meeshy (#22939), et le mot qui les a appelés.
    struct Suggested: Equatable, Sendable {
        let items: [Item]
        /// Le mot du texte qui a appelé « Suggérés », tel qu'écrit.
        let word: String?
        /// `false` : le texte n'appelait rien, et c'est le moment qui remplit « Suggérés ».
        let fromText: Bool

        var stickers: [MeeSticker] { items.compactMap(\.meeSticker) }
    }

    /// Les stickers que le texte appelle : les Mee de ses emojis, dans leur ordre, puis ceux du catalogue que
    /// son sens appelle, puis les voisins d'intention des Mee, sans doublon. Le texte n'appelle rien : ceux
    /// que le moment appelle. `nil` : rien n'est appelé.
    static func suggested(reading: ComposerTextReading, catalog: [MeeSticker],
                          catalogue: StickerCatalogueSource? = nil,
                          moment: StickerMomentReading? = nil) -> Suggested? {
        let called = reading.emojis.flatMap { emoji in catalog.filter { $0.emoji == emoji } }
        let meant = catalogue.map { suggestions(for: reading, in: $0) } ?? []
        guard !called.isEmpty || !meant.isEmpty else { return momentary(moment, in: catalogue) }
        let word = called.first.flatMap { first in reading.cues.first { cue in cue.emojis.contains(first.emoji) }?.word }
        let intents = called.map(\.intent)
        let neighbours = catalog.filter { intents.contains($0.intent) }
        let ordered = (called.map(Item.mee) + meant + neighbours.map(Item.mee)).reduce(into: [Item]()) { acc, item in
            if !acc.contains(item) { acc.append(item) }
        }
        return Suggested(items: Array(ordered.prefix(suggestedLimit)), word: word, fromText: true)
    }

    /// Les puces du panneau. Mee, Meo et leurs Instants sont toujours servis par la vue : les trois types ont
    /// toujours du contenu.
    static func chips(suggested: Suggested?, recents: [StickerUsageEntry],
                      favorites: [StickerUsageEntry], gif: Bool = false) -> [StickerFlatChip] {
        StickerFlatChip.offered(suggested: suggested != nil, favorites: !favorites.isEmpty, recents: !recents.isEmpty,
                                kinds: Set(StickerKind.allCases), gif: gif)
    }

    /// La puce active quand on touche le sticker de la barre : « Suggérés » s'il vient du texte (#23097),
    /// « Récents » s'il est le plus récent, sinon Récents ou le premier type servi.
    static func opening(for pick: ComposerStickerSuggestion.Pick?, chips: [StickerFlatChip]) -> StickerFlatChip {
        StickerFlatChip.opening(fromText: pick?.fromText == true, fromRecent: pick?.origin == .recent,
                                completingDuo: false, among: chips)
    }
}
