import Foundation

/// **La clé d'un emoji (#23141)** — `emojiStickerKey` et `emojiGlyphFromStickerKey` de
/// `packages/shared/types/sticker-ref.ts` : ses points de code en hexadécimal minuscule, sans zéro de tête,
/// joints par « - ». Au plus seize points ; un chiffre, « # » ou « * » n'y entre que fermé par la touche
/// U+20E3 ; un liant, une touche ou un sélecteur de présentation ne l'ouvre jamais.
extension EmojiStickerRef {

    /// Ce qui peut ouvrir ou composer une clé d'emoji.
    static let scalars: [ClosedRange<UInt32>] = [
        0x00A9...0x00A9, 0x00AE...0x00AE, 0x203C...0x203C, 0x2049...0x2049, 0x2122...0x2122,
        0x2139...0x2139, 0x2194...0x2199, 0x21A9...0x21AA, 0x231A...0x231B, 0x2328...0x2328,
        0x23CF...0x23CF, 0x23E9...0x23F3, 0x23F8...0x23FA, 0x24C2...0x24C2, 0x25AA...0x25AB,
        0x25B6...0x25B6, 0x25C0...0x25C0, 0x25FB...0x25FE, 0x2600...0x27BF, 0x2934...0x2935,
        0x2B05...0x2B07, 0x2B1B...0x2B1C, 0x2B50...0x2B50, 0x2B55...0x2B55, 0x3030...0x3030,
        0x303D...0x303D, 0x3297...0x3297, 0x3299...0x3299, 0x1F000...0x1FFFD,
    ]

    /// Ce qui compose une clé sans l'ouvrir : liant (ZWJ), touche, sélecteurs de présentation.
    static let components: [ClosedRange<UInt32>] = [0x200D...0x200D, 0x20E3...0x20E3, 0xFE0E...0xFE0F]

    /// Ce que l'identité d'un emoji ignore : avec ou sans sélecteur, c'est le même emoji.
    static let presentationSelectors: [ClosedRange<UInt32>] = [0xFE0E...0xFE0F]

    /// Un chiffre, « # » ou « * » : ils n'entrent dans une clé que fermés par la touche.
    static let keycapBases: [ClosedRange<UInt32>] = [0x0023...0x0023, 0x002A...0x002A, 0x0030...0x0039]

    private static let zeroWidthJoiner: UInt32 = 0x200D
    private static let emojiPresentation: UInt32 = 0xFE0F
    private static let combiningKeycap: UInt32 = 0x20E3

    /// La clé d'un emoji, ou `nil` si le texte n'en est pas un.
    public static func key(forGlyph glyph: String) -> String? {
        guard glyph.utf16.count <= StickerRefLimits.maxEmojiCodePoints * 2 else { return nil }
        let points = glyph.unicodeScalars.map(\.value)
        guard isEmojiSequence(points) else { return nil }
        return points.map { String($0, radix: 16) }.joined(separator: "-")
    }

    /// Le glyphe d'une clé d'emoji, ou `nil` si la clé n'en désigne aucun.
    public static func glyph(forKey key: String) -> String? {
        let hexes = key.split(separator: "-", omittingEmptySubsequences: false)
        guard (1...StickerRefLimits.maxEmojiCodePoints).contains(hexes.count), hexes.allSatisfy(isHexCodePoint) else {
            return nil
        }
        let points = hexes.compactMap { UInt32($0, radix: 16) }
        guard isEmojiSequence(points) else { return nil }
        var scalars = String.UnicodeScalarView()
        for point in points {
            guard let scalar = Unicode.Scalar(point) else { return nil }
            scalars.append(scalar)
        }
        return String(scalars)
    }

    /// La clé sans ses sélecteurs de présentation : ce que l'identité d'un item retient.
    var identityKey: String {
        key.split(separator: "-", omittingEmptySubsequences: false)
            .filter { hex in UInt32(hex, radix: 16).map { !StickerTextLaw.contains(Self.presentationSelectors, $0) } ?? true }
            .joined(separator: "-")
    }

    /// `[1-9a-f][0-9a-f]{0,5}` : un point de code en hexadécimal minuscule, sans zéro de tête.
    private static func isHexCodePoint(_ hex: Substring) -> Bool {
        let bytes = Array(hex.utf8)
        let isHexDigit = { (byte: UInt8) in (0x30...0x39).contains(byte) || (0x61...0x66).contains(byte) }
        guard let first = bytes.first, (1...6).contains(bytes.count), first != 0x30 else { return false }
        return bytes.allSatisfy(isHexDigit)
    }

    static func isEmojiSequence(_ points: [UInt32]) -> Bool {
        guard (1...StickerRefLimits.maxEmojiCodePoints).contains(points.count), points.last != zeroWidthJoiner,
              StickerTextLaw.tagsOnlyInFlags(points) else { return false }
        return points.indices.allSatisfy { index in
            let point = points[index]
            return StickerTextLaw.contains(scalars, point)
                || (StickerTextLaw.contains(keycapBases, point) && closesKeycap(points, at: index))
                || (index > 0 && StickerTextLaw.contains(components, point))
                || StickerTextLaw.isTag(point)
        }
    }

    private static func closesKeycap(_ points: [UInt32], at index: Int) -> Bool {
        let next = points.indices.contains(index + 1) ? points[index + 1] : nil
        let after = points.indices.contains(index + 2) ? points[index + 2] : nil
        return next == combiningKeycap || (next == emojiPresentation && after == combiningKeycap)
    }
}
