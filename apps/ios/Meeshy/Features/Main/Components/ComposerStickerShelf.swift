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
    /// que le moment appelle. Le sticker posé sur la barre (`pick`) prend la TÊTE, suivi de ses semblables :
    /// la section que son toucher ouvre le montre toujours (#23097). `nil` : rien n'est appelé.
    static func suggested(reading: ComposerTextReading, catalog: [MeeSticker],
                          catalogue: StickerCatalogueSource? = nil,
                          moment: StickerMomentReading? = nil,
                          pick: ComposerStickerSuggestion.Pick? = nil) -> Suggested? {
        let base = called(reading: reading, catalog: catalog, catalogue: catalogue) ?? momentary(moment, in: catalogue)
        guard let pick else { return base }
        let semblables = similar(to: pick.sticker, catalog: catalog, in: catalogue)
        let served = base?.items ?? []
        let following = base?.fromText == true ? served + semblables : semblables + served
        return Suggested(items: Array(deduplicated([.mee(pick.sticker)] + following).prefix(suggestedLimit)),
                         word: base?.word ?? pick.word, fromText: base?.fromText ?? false)
    }

    private static func called(reading: ComposerTextReading, catalog: [MeeSticker],
                               catalogue: StickerCatalogueSource?) -> Suggested? {
        let called = reading.emojis.flatMap { emoji in catalog.filter { $0.emoji == emoji } }
        let meant = catalogue.map { suggestions(for: reading, in: $0) } ?? []
        guard !called.isEmpty || !meant.isEmpty else { return nil }
        let word = called.first.flatMap { first in reading.cues.first { cue in cue.emojis.contains(first.emoji) }?.word }
        let intents = called.map(\.intent)
        let neighbours = catalog.filter { intents.contains($0.intent) }
        let ordered = deduplicated(called.map(Item.mee) + meant + neighbours.map(Item.mee))
        return Suggested(items: Array(ordered.prefix(suggestedLimit)), word: word, fromText: true)
    }

    private static func deduplicated(_ items: [Item]) -> [Item] {
        items.reduce(into: [Item]()) { acc, item in
            if !acc.contains(item) { acc.append(item) }
        }
    }

    /// Les puces du panneau. Mee, Meo et leurs Instants sont toujours servis par la vue : les trois types ont
    /// toujours du contenu.
    static func chips(suggested: Suggested?, recents: [StickerUsageEntry],
                      favorites: [StickerUsageEntry], gif: Bool = false) -> [StickerFlatChip] {
        StickerFlatChip.offered(suggested: suggested != nil, favorites: !favorites.isEmpty, recents: !recents.isEmpty,
                                kinds: [.normal, .duo], gif: gif)
    }

    /// Ce que la vue des Instants range (#23220, #23669) : TOUS les Instants que la vue du SDK montre — les
    /// stickers vivants, ceux de Mee, ceux du catalogue qui écrivent leur donnée, et leurs versions en direct —,
    /// assemblés par SA loi. Recopier une liste ici a déjà fait manquer les onglets Date, Distance et Niveau.
    static func instantItems(catalogue: StickerCatalogueSource?) -> [StickerShelfItem] {
        let entries = (catalogue?.offered ?? []).map { StickerCatalogueShelf.item($0, instants: catalogue?.instants ?? [:]) }
        return StickerShelfItem.assembled(vivants: StickerVivant.allCases, meeInstants: MeeInstantCatalog.all, catalogue: entries)
    }

    /// Ce que la vue des Instants range sous une puce (Instant, ou Vivant pour leurs versions en direct) : ses
    /// Instants, et sous Instant les familles vivantes — la même loi que la vue du SDK.
    static func instantOffers(for chip: StickerFlatChip, in items: [StickerShelfItem]) -> [StickerInstantOffer] {
        StickerInstantTabs.offers(StickerShelfItem.shown(by: chip, in: items),
                                  families: StickerFlatChip.families(of: chip, offered: StickerFlatChip.livingFamilies))
    }

    /// La puce active quand on touche le sticker de la barre : « Suggérés » s'il vient du texte (#23097),
    /// « Récents » s'il est le plus récent, sinon Récents ou le premier type servi.
    static func opening(for pick: ComposerStickerSuggestion.Pick?, chips: [StickerFlatChip]) -> StickerFlatChip {
        StickerFlatChip.opening(fromText: pick?.fromText == true, fromRecent: pick?.origin == .recent,
                                completingDuo: false, among: chips)
    }
}
