import Foundation
import MeeshySDK

// MARK: - La vue Stickers à plat : ses puces (#23116)

/// **Ce que la rangée de puces de la vue Stickers propose.** Une seule rangée,
/// plus aucune seconde barre d'onglets : les raccourcis de l'auteur (Suggérés,
/// Favoris, Récents), puis les trois types de sticker, avec les stickers
/// vivants à côté des Instants (#23432), puis GIF.
///
/// « Suggérés » reste une puce, et non une section en tête de Récents : l'écran
/// 11 de la barre la montre, et le sticker de la barre ouvre la vue SUR elle,
/// le sticker touché mis en valeur (#23097). Une puce sans contenu n'existe pas
/// (loi 3) — GIF compris, tant que rien ne la sert.
nonisolated public enum StickerFlatChip: String, CaseIterable, Hashable, Identifiable, Sendable {
    case suggested
    case favorites
    case recents
    case normal
    case instant
    /// Les stickers vivants (#23432) : des Instants par construction, une
    /// famille à part pour l'auteur, juste à côté des Instants.
    case vivant
    case duo
    case gif

    public var id: String { rawValue }

    /// Le type de sticker que la puce montre ; `nil` pour un raccourci.
    public var kind: StickerKind? {
        switch self {
        case .normal: .normal
        case .instant: .instant
        case .duo: .duo
        case .suggested, .favorites, .recents, .vivant, .gif: nil
        }
    }

    /// Les puces servies, dans l'ordre — la règle PURE.
    public static func offered(suggested: Bool, favorites: Bool, recents: Bool,
                               kinds: Set<StickerKind>, vivant: Bool = false, gif: Bool) -> [StickerFlatChip] {
        let served: [StickerFlatChip: Bool] = [
            .suggested: suggested, .favorites: favorites, .recents: recents,
            .normal: kinds.contains(.normal), .instant: kinds.contains(.instant), .vivant: vivant,
            .duo: kinds.contains(.duo), .gif: gif,
        ]
        return allCases.filter { served[$0] == true }
    }

    /// La puce sur laquelle la vue s'ouvre : Suggérés quand le texte appelle un
    /// sticker, Duo quand une moitié attend son complément, sinon Récents, sinon
    /// Suggérés quand le moment le remplit (#23125), sinon le premier type servi.
    public static func opening(fromText: Bool, fromRecent: Bool, completingDuo: Bool,
                               among offered: [StickerFlatChip]) -> StickerFlatChip {
        let wishes: [StickerFlatChip] = (fromText ? [.suggested] : [])
            + (completingDuo ? [.duo] : [])
            + (fromRecent ? [.recents] : [])
            + [.recents, .suggested, .normal]
        return wishes.first(where: offered.contains) ?? offered.first ?? .normal
    }

    /// La puce choisie si elle est encore servie, sinon l'ouverture.
    public static func resolved(_ chosen: StickerFlatChip?, opening: StickerFlatChip,
                                among offered: [StickerFlatChip]) -> StickerFlatChip {
        guard let chosen, offered.contains(chosen) else { return opening }
        return chosen
    }

    /// **Le choix qui survit à un changement d'offre** (#23326). Une puce qui QUITTE l'offre (servie avant,
    /// absente après) est oubliée : la vue est retombée sur l'ouverture, et c'est là que l'auteur est. Sans
    /// cet oubli, retirer le dernier favori puis en épingler un depuis Récents ramenait la vue sur Favoris,
    /// sous le doigt. Une puce pas encore servie reste retenue : Suggérés attend le catalogue (#23097).
    public static func kept(_ chosen: StickerFlatChip?, before: [StickerFlatChip],
                            after: [StickerFlatChip]) -> StickerFlatChip? {
        guard let chosen, before.contains(chosen), !after.contains(chosen) else { return chosen }
        return nil
    }

    // MARK: Les constructions

    /// Les familles qui portent une donnée VIVANTE : ses mots, son lieu,
    /// l'heure, la météo. Elles vivent sous Instant.
    public static let livingFamilies: [StickerPaletteTab] = [.text, .place, .time, .weather]

    /// **Les familles de construction qu'une puce montre**, sous ses stickers :
    /// Mes stickers et les décorations figées sous Normal, les familles
    /// vivantes sous Instant. L'emoji n'appartient à aucune — il a son onglet.
    public static func families(of chip: StickerFlatChip, offered: [StickerPaletteTab]) -> [StickerPaletteTab] {
        switch chip {
        case .normal:
            let decorations = offered.filter { $0 != .emoji && $0 != .library && !livingFamilies.contains($0) }
            return offered.filter { $0 == .library } + decorations
        case .instant:
            return livingFamilies.filter(offered.contains)
        case .suggested, .favorites, .recents, .vivant, .duo, .gif:
            return []
        }
    }

    /// Les familles servies qu'aucune puce ne montre — l'emoji mis à part. Le
    /// témoin de complétude : une famille oubliée ne casse rien, elle disparaît.
    public static func unreachable(among offered: [StickerPaletteTab]) -> [StickerPaletteTab] {
        let reached = Set(allCases.flatMap { families(of: $0, offered: offered) })
        return offered.filter { $0 != .emoji && !reached.contains($0) }
    }

    // MARK: Le mot et le glyphe

    /// `.module` est isolé au `MainActor` (SE-0466) ; comme `MeeSticker.Intent.title`
    /// (`MeeStickerCatalog.swift`), ce membre déroge donc au `nonisolated` du type.
    @MainActor
    public var title: String {
        switch self {
        case .suggested:
            String(localized: "sticker.flat.chip.suggested", defaultValue: "Suggérés", bundle: .module)
        case .favorites:
            String(localized: "sticker.sheet.tab.favorites", defaultValue: "Favoris", bundle: .module)
        case .recents:
            String(localized: "sticker.sheet.tab.recents", defaultValue: "Récents", bundle: .module)
        case .normal:
            String(localized: "sticker.flat.chip.normal", defaultValue: "Normal", bundle: .module)
        case .instant:
            String(localized: "sticker.flat.chip.instant", defaultValue: "Instant", bundle: .module)
        case .vivant:
            String(localized: "sticker.flat.chip.vivant", defaultValue: "Vivant", bundle: .module)
        case .duo:
            String(localized: "sticker.flat.chip.duo", defaultValue: "Duo", bundle: .module)
        case .gif:
            String(localized: "sticker.flat.chip.gif", defaultValue: "GIF", bundle: .module)
        }
    }

    public var symbolName: String {
        switch self {
        case .suggested: "sparkles"
        case .favorites: "star.fill"
        case .recents: "clock.arrow.circlepath"
        case .normal: "face.smiling"
        case .instant: "clock.badge"
        case .vivant: "dot.radiowaves.left.and.right"
        case .duo: "person.2.fill"
        case .gif: "play.rectangle"
        }
    }
}

// MARK: - Les sections : les catégories en intertitres

/// Une section de la grille : son humeur (l'intertitre) ou `nil`, et ses
/// éléments dans l'ordre.
nonisolated public struct StickerFlatSection: Identifiable, Equatable, Sendable {
    public let mood: String?
    public let items: [StickerShelfItem]
    public var id: String { mood ?? "" }

    public init(mood: String?, items: [StickerShelfItem]) {
        self.mood = mood
        self.items = items
    }
}

/// **Ce que la grille d'une puce montre** — les règles PURES.
nonisolated public enum StickerFlatListing {

    /// Les sections d'une puce : restreintes à `category` quand l'auteur en a
    /// choisi une ; une section par humeur quand il y en a au moins deux,
    /// dans l'ordre du catalogue, ce qui n'en a pas fermant la liste ; une
    /// seule section sans intertitre sinon.
    public static func sections(_ items: [StickerShelfItem], moods: StickerShelfMoods,
                                category: String?) -> [StickerFlatSection] {
        let kept = category.map { wanted in items.filter { moods.mood(of: $0) == wanted } } ?? items
        guard !kept.isEmpty else { return [] }
        let categories = moods.categories(of: kept)
        guard categories.count >= 2 else { return [StickerFlatSection(mood: nil, items: kept)] }
        let titled = categories.map { mood in
            StickerFlatSection(mood: mood, items: kept.filter { moods.mood(of: $0) == mood })
        }
        let untitled = kept.filter { moods.mood(of: $0) == nil }
        return titled + (untitled.isEmpty ? [] : [StickerFlatSection(mood: nil, items: untitled)])
    }

    /// Des rangées de `columns` éléments : chacune est un enfant direct de la
    /// pile paresseuse, d'une hauteur connue, donc seules celles de l'écran existent.
    public static func rows(_ items: [StickerShelfItem], columns: Int) -> [[StickerShelfItem]] {
        let width = max(1, columns)
        return stride(from: 0, to: items.count, by: width).map { start in
            Array(items[start..<min(start + width, items.count)])
        }
    }

    /// **La recherche unique** : par le titre, sans casse ni accent, et par le
    /// SENS que lit l'index du catalogue (`catalogueHits` : les identifiants de
    /// CASES qu'il a trouvées, stickers du catalogue comme Mee — #22958). Une
    /// requête vide laisse tout passer.
    public static func matching(_ items: [StickerShelfItem], query: String,
                                catalogueHits: Set<String>) -> [StickerShelfItem] {
        let wanted = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !wanted.isEmpty else { return items }
        return items.filter { item in
            if catalogueHits.contains(item.id) { return true }
            return words(of: item).contains { $0.range(of: wanted, options: [.caseInsensitive, .diacriticInsensitive]) != nil }
        }
    }

    private static func words(of item: StickerShelfItem) -> [String] {
        switch item {
        case .mee(let sticker): [sticker.title, sticker.emoji]
        case .meeInstant(let instant): [instant.title]
        case .vivant(let vivant): [vivant.rawValue, vivant.emoji]
        case .live(let offered): words(of: offered)
        case .catalogue(let entry), .catalogueInstant(let entry, _): [entry.title, entry.emoji ?? ""]
        case .pack(_, let item): [item.title, item.emoji]
        case .library: []
        case .packRef(let item): [item.title, item.ref.alt]
        }
    }
}
