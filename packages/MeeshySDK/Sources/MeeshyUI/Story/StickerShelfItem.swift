import Foundation
import MeeshySDK

// MARK: - La vue Stickers à plat (#23115)

/// **Un élément affichable de la vue Stickers**, quelle que soit sa source :
/// Mee, Meo et Mee & Meo, les Instants de Mee, le catalogue Meeshy, un pack
/// tiers installé, Mes stickers, et les dessins d'Instants qui écrivent leur
/// donnée dans leur dessin (#23432). Chacun a UN type — la puce qui le montre.
nonisolated public enum StickerShelfItem: Identifiable, Equatable, Sendable {
    case mee(MeeSticker)
    case meeInstant(MeeInstant)
    case vivant(StickerVivant)
    /// Un Instant qui PEUT vivre, offert sous la puce Vivant : touché, il part
    /// EN DIRECT (#23432). Se construit par `offeredLive`, jamais à la main.
    indirect case live(StickerShelfItem)
    case catalogue(StickerCatalogueEntry)
    /// Un dessin du catalogue qui ÉCRIT sa donnée dans son style (#23591) : son
    /// film sans donnée, et ce que le relevé a lu de ses lignes.
    case catalogueInstant(StickerCatalogueEntry, StickerCatalogueInstant)
    case pack(slug: String, item: StickerPackItem)
    case library(StoryStickerLibraryItem)
    /// Un item d'un pack INSTALLÉ, par sa référence et l'item du manifeste qui la dessine (#23147).
    case packRef(StickerInstalledShelfItem)

    public var id: String {
        switch self {
        case .mee(let sticker): "mee:\(sticker.id)"
        case .meeInstant(let instant): "instant:\(instant.id)"
        case .vivant(let vivant): "vivant:\(vivant.id)"
        case .live(let item): "live:\(item.id)"
        case .catalogue(let entry), .catalogueInstant(let entry, _): "cat:\(entry.id)"
        case .pack(let slug, let item): "pack:\(slug)/\(item.key)"
        case .library(let item): "library:\(item.id)"
        case .packRef(let item): "ref:\(item.id)"
        }
    }

    public var kind: StickerKind {
        switch self {
        case .mee: .normal
        case .meeInstant, .vivant, .live, .catalogueInstant: .instant
        case .catalogue(let entry): entry.stickerKind
        case .pack(_, let item): item.stickerKind
        case .library: .normal
        case .packRef(let item): item.kind
        }
    }

    /// Les seuls éléments d'un type, dans leur ordre — ce qu'une puce montre.
    public static func only(_ kind: StickerKind, in items: [StickerShelfItem]) -> [StickerShelfItem] {
        items.filter { $0.kind == kind }
    }

    /// **La puce qui le montre.** Celle de son type, sauf pour un Instant
    /// offert EN DIRECT : la puce Vivant (#23432).
    public var chip: StickerFlatChip {
        if case .live = self { return .vivant }
        switch kind {
        case .normal: return .normal
        case .instant: return .instant
        case .duo: return .duo
        }
    }

    /// **La version EN DIRECT de cet élément**, s'il porte une donnée qui peut
    /// vivre — un dessin ou un Instant de Mee qui écrit l'heure ; `nil` sinon.
    /// Le direct est un choix de l'expéditeur : l'élément reste offert figé
    /// sous sa propre puce.
    public var offeredLive: StickerShelfItem? {
        switch self {
        case .vivant(let vivant): vivant.livable == nil ? nil : .live(self)
        case .meeInstant(let instant): instant.livable == nil ? nil : .live(self)
        case .catalogueInstant(_, let instant): instant.livable == nil ? nil : .live(self)
        case .mee, .live, .catalogue, .pack, .library, .packRef: nil
        }
    }

    /// **Ce que la vue à plat range, Mee mis à part** (#23669) : les stickers vivants, les Instants de Mee, la
    /// version EN DIRECT de ceux qui peuvent vivre, puis le catalogue, Instants compris. LA loi que la vue et le
    /// panneau du composer partagent : les onglets que le panneau dessine sont ceux des Instants que la vue montre.
    public static func assembled(vivants: [StickerVivant], meeInstants: [MeeInstant],
                                 catalogue: [StickerShelfItem]) -> [StickerShelfItem] {
        let instants = vivants.map(StickerShelfItem.vivant) + meeInstants.map(StickerShelfItem.meeInstant)
        return instants + (instants + catalogue).compactMap(\.offeredLive) + catalogue
    }

    /// Les seuls éléments qu'une puce montre, dans leur ordre.
    public static func shown(by chip: StickerFlatChip, in items: [StickerShelfItem]) -> [StickerShelfItem] {
        items.filter { $0.chip == chip }
    }
}

/// **Les humeurs du catalogue, lues pour la vue à plat** : l'humeur de chaque
/// élément (un Mee prend celle de son entrée du catalogue), et les catégories
/// d'un ensemble — les intertitres et le filtre. Un Instant de Mee aussi :
/// le catalogue le porte sous le même `templateId`.
nonisolated public struct StickerShelfMoods: Sendable {
    private let moodByTemplateID: [String: String]
    private let order: [String]

    public init(catalogue: [StickerCatalogueEntry], order: [String]) {
        moodByTemplateID = Dictionary(catalogue.map { ($0.templateId, $0.mood) }, uniquingKeysWith: { first, _ in first })
        self.order = order
    }

    public func mood(of item: StickerShelfItem) -> String? {
        switch item {
        case .catalogue(let entry), .catalogueInstant(let entry, _): entry.mood
        case .mee(let sticker): moodByTemplateID[sticker.templateId]
        case .meeInstant(let instant): moodByTemplateID[instant.templateId]
        case .live(let offered): mood(of: offered)
        case .vivant, .pack, .library: nil
        case .packRef(let item): item.item.meaning.mood?.rawValue
        }
    }

    /// Les humeurs présentes, dans l'ordre du catalogue ; une humeur qu'il ne
    /// déclare pas vient ensuite, dans l'ordre où elle paraît.
    public func categories(of items: [StickerShelfItem]) -> [String] {
        let present = items.compactMap(mood(of:)).reduce(into: [String]()) { moods, mood in
            if !moods.contains(mood) { moods.append(mood) }
        }
        return order.filter(present.contains) + present.filter { !order.contains($0) }
    }
}

extension StickerInstantData {
    /// L'emplacement de Mee que cette donnée remplit — le contrat du fil
    /// partagé avec le web (`MeeSlot`) ; les autres données n'en ont pas.
    nonisolated public var meeSlot: MeeSlot? {
        switch self {
        case .heure: .time
        case .lieu: .place
        case .meteo: .weather
        case .texte: .message
        default: nil
        }
    }
}

extension StickerInstantValues {
    /// Ce que les champs saisis écrivent dans un Instant de Mee.
    nonisolated public var meeSlots: [MeeSlot: String] {
        Dictionary(uniqueKeysWithValues: filled.compactMap { datum, value in
            datum.meeSlot.map { ($0, value) }
        })
    }
}
