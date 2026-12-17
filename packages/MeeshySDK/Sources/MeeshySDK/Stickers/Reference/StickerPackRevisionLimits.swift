import Foundation

/// **Les plafonds du manifeste d'une version de pack (#23141, #23143)** — `STICKER_PACK_REVISION_LIMITS` de
/// `packages/shared/types/sticker-pack-revision.ts`, ceux qu'il emprunte compris : les vecteurs communs les
/// portent un par un. Toute longueur de texte se compte en unités UTF-16 ; chaque borne est comprise.
public enum StickerPackRevisionLimits {
    public static let maxRev = StickerRefLimits.maxRev
    public static let maxPackSlugLength = 24
    public static let maxPublisherSlugLength = 40
    public static let maxPublisherNameLength = 60
    public static let maxNameLength = 40
    public static let maxDescriptionLength = 280
    public static let maxPrice = 10_000
    public static let maxCategories = 100
    public static let maxCategoryKeyLength = 32
    public static let maxCategoryLabelLength = 40
    public static let minItems = 3
    public static let maxItems = 1000
    public static let maxKeyLength = StickerRefLimits.maxKeyLength
    public static let maxTitleLength = 80
    public static let maxAltLength = 32
    public static let maxKeywords = 24
    public static let maxKeywordLength = 64
    /// Une variante par langue, et une pour toutes.
    public static let maxVariants = StickerRefLimits.packLanguages.count + 1
    public static let maxVariantBytes = 2_147_483_647
    public static let maxZones = 3
    /// Le carré de référence des zones de texte, en pixels.
    public static let canvas = 512
    public static let minZoneEdge = 32
    /// L'inclinaison d'une zone au plus, en degrés de part et d'autre (#23796).
    public static let maxZoneRotation = 45
    public static let maxZoneFontLength = 40
    public static let maxZoneLabelLength = 24
    public static let maxSlotLength = StickerRefLimits.maxSlotNameLength
    public static let maxZoneTextLength = 60
    public static let maxZoneLines = 3
    public static let minFontSize = 14
    public static let maxFontSize = 96
    public static let maxCombinations = 40
    public static let maxCombinationKeyLength = 32

    /// Les espaces et fins de ligne d'ECMAScript : aucun texte du manifeste n'en commence ni n'en finit.
    public static let textWhitespace: [ClosedRange<UInt32>] = [
        0x0009...0x000D, 0x0020...0x0020, 0x00A0...0x00A0, 0x1680...0x1680, 0x2000...0x200A,
        0x2028...0x2029, 0x202F...0x202F, 0x205F...0x205F, 0x3000...0x3000, 0xFEFF...0xFEFF,
    ]

    /// Les slugs qu'aucun pack de stickers ne prend : les segments d'adresse de l'API des packs et les onglets
    /// fixes des boutiques, puis les noms que prend la référence.
    public static let reservedSlugs = ["submissions", "pending", "installed", "mine", "favorites", "shop", "aliases"]
        + StickerRefLimits.referenceNamespaces
}
