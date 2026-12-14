import Foundation

/// **Les bornes d'une référence de sticker (#23141)** — `STICKER_REF_LIMITS` de
/// `packages/shared/types/sticker-ref.ts`, que les vecteurs communs portent un par un. Toute longueur de
/// texte se compte en unités UTF-16, comme le web la compte.
public enum StickerRefLimits {
    public static let maxRev = 2_147_483_647
    public static let maxPackSlugLength = 24
    public static let maxKeyLength = 64
    public static let maxAltLength = 100
    public static let maxSlots = 3
    public static let maxSlotNameLength = 32
    public static let maxSlotTextLength = 60
    public static let userIdLength = 32
    public static let maxEmojiCodePoints = 16
    public static let maxProviderSlugLength = 200
    public static let maxProviderTitleLength = 140
    public static let maxProviderEdge = 4096
    public static let maxProviderSourceEdge = 2_147_483_647

    /// Les sept langues d'un pack, dans leur ordre (`PACK_LANGUAGES`).
    public static let packLanguages = ["fr", "en", "es", "pt", "de", "it", "ar"]

    /// Les noms que prend la référence pour ses genres sans pack (`STICKER_REFERENCE_PACK_SLUGS`) : aucun pack ne les prend.
    public static let referenceNamespaces = ["user", "emoji", "klipy"]
}

/// Les motifs ASCII des slugs et des clés, lus octet par octet, sans expression régulière.
enum StickerRefPattern {

    private static func isLower(_ byte: UInt8) -> Bool { (0x61...0x7a).contains(byte) }
    private static func isUpper(_ byte: UInt8) -> Bool { (0x41...0x5a).contains(byte) }
    private static func isDigit(_ byte: UInt8) -> Bool { (0x30...0x39).contains(byte) }
    private static func isHyphen(_ byte: UInt8) -> Bool { byte == 0x2d }

    /// `^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$` : le slug d'un pack, la clé d'une catégorie ou d'une combinaison.
    static func isSlug(_ text: String) -> Bool {
        let bytes = Array(text.utf8)
        guard let first = bytes.first, let last = bytes.last, !isHyphen(first), !isHyphen(last) else { return false }
        return bytes.allSatisfy { isLower($0) || isDigit($0) || isHyphen($0) }
    }

    /// `^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$`, au plus `maxKeyLength`, sans « .. » : la clé d'un item, jamais un chemin.
    static func isItemKey(_ text: String) -> Bool {
        let bytes = Array(text.utf8)
        let isAlphanumeric = { (byte: UInt8) in isLower(byte) || isUpper(byte) || isDigit(byte) }
        guard bytes.count <= StickerRefLimits.maxKeyLength, let first = bytes.first, let last = bytes.last,
              isAlphanumeric(first), isAlphanumeric(last),
              !zip(bytes, bytes.dropFirst()).contains(where: { $0 == 0x2e && $1 == 0x2e }) else { return false }
        return bytes.allSatisfy { isAlphanumeric($0) || $0 == 0x2e || $0 == 0x5f || isHyphen($0) }
    }

    /// `^[a-z][a-zA-Z0-9]*$`, au plus `maxSlotNameLength` : le nom d'une zone, la clé d'un texte de la référence.
    static func isSlotName(_ text: String) -> Bool {
        let bytes = Array(text.utf8)
        guard bytes.count <= StickerRefLimits.maxSlotNameLength, let first = bytes.first, isLower(first) else { return false }
        return bytes.allSatisfy { isLower($0) || isUpper($0) || isDigit($0) }
    }

    /// `^[a-z]{2,3}$` : la langue de la variante que l'expéditeur a vue.
    static func isLanguage(_ text: String) -> Bool {
        let bytes = Array(text.utf8)
        return (2...3).contains(bytes.count) && bytes.allSatisfy(isLower)
    }

    /// `^[0-9a-f]{n}$` : l'identifiant d'un sticker de bibliothèque, une empreinte SHA-256.
    static func isLowerHex(_ text: String, count: Int) -> Bool {
        let bytes = Array(text.utf8)
        return bytes.count == count && bytes.allSatisfy { isDigit($0) || (0x61...0x66).contains($0) }
    }

    /// `^[a-z0-9]+(?:-[a-z0-9]+)*$`, au plus `maxZoneFontLength` : l'identifiant de la police d'une zone (#23530).
    static func isZoneFont(_ text: String) -> Bool {
        let bytes = Array(text.utf8)
        guard bytes.count <= StickerPackRevisionLimits.maxZoneFontLength, let first = bytes.first, let last = bytes.last,
              !isHyphen(first), !isHyphen(last),
              !zip(bytes, bytes.dropFirst()).contains(where: { isHyphen($0) && isHyphen($1) }) else { return false }
        return bytes.allSatisfy { isLower($0) || isDigit($0) || isHyphen($0) }
    }

    /// `^#[0-9a-fA-F]{6}$` : la couleur d'une zone.
    static func isColor(_ text: String) -> Bool {
        let bytes = Array(text.utf8)
        return bytes.count == 7 && bytes[0] == 0x23
            && bytes.dropFirst().allSatisfy { isDigit($0) || (0x61...0x66).contains($0) || (0x41...0x46).contains($0) }
    }

    /// `^[A-Za-z0-9._~-]+$`, au plus `maxProviderSlugLength`, jamais seulement des points : il s'écrit tel quel
    /// dans le chemin `share/{slug}` et dans la liste `items?slugs=`.
    static func isProviderSlug(_ text: String) -> Bool {
        let bytes = Array(text.utf8)
        guard !bytes.isEmpty, bytes.count <= StickerRefLimits.maxProviderSlugLength,
              !bytes.allSatisfy({ $0 == 0x2e }) else { return false }
        return bytes.allSatisfy { isLower($0) || isUpper($0) || isDigit($0) || [0x2e, 0x5f, 0x7e, 0x2d].contains($0) }
    }
}
