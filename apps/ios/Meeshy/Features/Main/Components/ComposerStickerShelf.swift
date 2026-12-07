import Foundation
import MeeshySDK
import MeeshyUI

/// **L'onglet Stickers du panneau d'ajout** (écran 11 de la planche de la
/// barre, `vues/PanneauStickers.png` ; décision 4 de la planche, #22769) : des
/// filtres en haut — « Suggérés · Récents · Favoris · <intentions> · Tous » —,
/// une section par filtre, quatre colonnes. « Suggérés » n'existe que si le
/// texte en cours appelle un sticker ; un filtre vide est absent, jamais grisé.
/// « Tous » garde la feuille complète (recherche, packs, gabarits, boutique).
nonisolated enum ComposerStickerShelf {
    static let columns = 4
    /// Trois rangées : la section se lit d'un regard, le reste suit en dessous.
    static let suggestedLimit = 12
    /// L'ordre des filtres d'intention : la fête et l'amour d'abord, comme la
    /// planche (« Fête · Amour »), puis l'ordre du catalogue.
    static var intentOrder: [MeeSticker.Intent] {
        let first: [MeeSticker.Intent] = [.fete, .amour]
        return first + MeeStickerCatalog.intentOrder.filter { !first.contains($0) }
    }

    enum Filter: Hashable, Sendable {
        case suggested
        case recents
        case favorites
        case intent(MeeSticker.Intent)
        case all

        var key: String {
            switch self {
            case .suggested: "suggested"
            case .recents: "recents"
            case .favorites: "favorites"
            case .intent(let intent): "intent.\(intent.rawValue)"
            case .all: "all"
            }
        }

        init?(key: String) {
            switch key {
            case "suggested": self = .suggested
            case "recents": self = .recents
            case "favorites": self = .favorites
            case "all": self = .all
            default:
                guard key.hasPrefix("intent."), let intent = MeeSticker.Intent(rawValue: String(key.dropFirst(7))) else {
                    return nil
                }
                self = .intent(intent)
            }
        }
    }

    struct Section: Equatable, Identifiable, Sendable {
        let filter: Filter
        let stickers: [MeeSticker]
        /// Le mot du texte qui a appelé « Suggérés », tel qu'écrit.
        let word: String?

        var id: String { filter.key }
    }

    static func sections(reading: ComposerTextReading, recents: [StickerUsageEntry], favorites: [StickerUsageEntry],
                         catalog: [MeeSticker], intentOrder: [MeeSticker.Intent]) -> [Section] {
        let suggested = suggestedSection(reading: reading, catalog: catalog)
        let used = Section(filter: .recents, stickers: ComposerStickerSuggestion.meeStickers(recents, catalog: catalog), word: nil)
        let pinned = Section(filter: .favorites, stickers: ComposerStickerSuggestion.meeStickers(favorites, catalog: catalog),
                             word: nil)
        let intents = intentOrder.map { intent in
            Section(filter: .intent(intent), stickers: catalog.filter { $0.intent == intent }, word: nil)
        }
        return ([suggested, used, pinned] + intents).compactMap { $0 }.filter { !$0.stickers.isEmpty }
    }

    static func filters(_ sections: [Section]) -> [Filter] {
        sections.map(\.filter) + [.all]
    }

    /// Le filtre actif quand on touche le sticker de la barre : « Suggérés »
    /// s'il vient du texte, « Récents » s'il est le plus récent, sinon le premier servi.
    static func opening(for pick: ComposerStickerSuggestion.Pick?, sections: [Section]) -> Filter {
        let served = Set(sections.map(\.filter))
        if pick?.fromText == true, served.contains(.suggested) { return .suggested }
        if pick?.origin == .recent, served.contains(.recents) { return .recents }
        return sections.first?.filter ?? .all
    }

    /// Les stickers que le texte appelle, dans l'ordre de ses emojis, puis
    /// leurs voisins d'intention, sans doublon.
    private static func suggestedSection(reading: ComposerTextReading, catalog: [MeeSticker]) -> Section? {
        let called = reading.emojis.flatMap { emoji in catalog.filter { $0.emoji == emoji } }
        guard let first = called.first else { return nil }
        let word = reading.cues.first { cue in cue.emojis.contains(first.emoji) }?.word
        let intents = called.map(\.intent)
        let neighbours = catalog.filter { intents.contains($0.intent) }
        let stickers = (called + neighbours).reduce(into: [MeeSticker]()) { acc, sticker in
            if !acc.contains(sticker) { acc.append(sticker) }
        }
        return Section(filter: .suggested, stickers: Array(stickers.prefix(suggestedLimit)), word: word)
    }
}
