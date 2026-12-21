import Foundation

/// **La loi d'un texte de sticker (#23141)** — `isStickerText` et `isFilledStickerText` de
/// `packages/shared/types/sticker-ref.ts` : le repli d'une référence, le texte d'une zone, un titre. Au
/// plus `maxLength` unités UTF-16, aucun caractère interdit, une balise seulement dans un drapeau de
/// subdivision dessiné. Un manifeste de pack la reprend, pour ne publier aucun texte qu'une référence
/// refuserait.
public enum StickerTextLaw {

    /// Contrôles C0 et C1, séparateurs de ligne et de paragraphe, formatage bidirectionnel, demi-paires de
    /// substitution (qu'une chaîne Swift ne porte jamais).
    static let forbidden: [ClosedRange<UInt32>] = [
        0x0000...0x001F, 0x007F...0x009F, 0x061C...0x061C, 0x200E...0x200F,
        0x2028...0x202E, 0x2066...0x2069, 0xD800...0xDFFF,
    ]

    /// Ce qui ne montre rien : espaces, caractères ignorables par défaut, blanc braille. Un texte fait
    /// seulement d'eux est blanc.
    static let blank: [ClosedRange<UInt32>] = [
        0x0020...0x0020, 0x00A0...0x00A0, 0x00AD...0x00AD, 0x034F...0x034F, 0x115F...0x1160,
        0x1680...0x1680, 0x17B4...0x17B5, 0x180B...0x180F, 0x2000...0x200D, 0x202F...0x202F,
        0x205F...0x2065, 0x206A...0x206F, 0x2800...0x2800, 0x3000...0x3000, 0x3164...0x3164,
        0xFE00...0xFE0F, 0xFEFF...0xFEFF, 0xFFA0...0xFFA0, 0xFFF0...0xFFF8, 0x1BCA0...0x1BCA3,
        0x1D173...0x1D17A, 0xE0000...0xE0FFF,
    ]

    static let flagBase: UInt32 = 0x1F3F4
    static let flagTags: ClosedRange<UInt32> = 0xE0020...0xE007E
    static let cancelTag: UInt32 = 0xE007F
    /// Une balise est un caractère ASCII décalé de U+E0000.
    static let tagOffset: UInt32 = 0xE0000

    /// Les drapeaux de subdivision que les plateformes dessinent (séquences RGI), par la suite ASCII de
    /// leurs balises : Angleterre, Écosse, pays de Galles.
    static let subdivisionFlags = ["gbeng", "gbsct", "gbwls"]

    public static func isStickerText(_ text: String, maxLength: Int) -> Bool {
        guard text.utf16.count <= maxLength else { return false }
        let points = text.unicodeScalars.map(\.value)
        return points.allSatisfy { !contains(forbidden, $0) } && tagsOnlyInFlags(points)
    }

    /// La même loi, pour un texte qui doit montrer quelque chose : un repli, un texte de zone.
    public static func isFilledStickerText(_ text: String, maxLength: Int) -> Bool {
        isStickerText(text, maxLength: maxLength) && !isBlank(text)
    }

    /// Un texte vide est blanc.
    static func isBlank(_ text: String) -> Bool {
        text.unicodeScalars.allSatisfy { contains(blank, $0.value) }
    }

    static func contains(_ ranges: [ClosedRange<UInt32>], _ point: UInt32) -> Bool {
        ranges.contains { $0.contains(point) }
    }

    static func isTag(_ point: UInt32) -> Bool {
        flagTags.contains(point) || point == cancelTag
    }

    private enum TagScan: Equatable {
        case text
        case flag
        case tags(String)
        case stray
    }

    /// Une balise ne sert qu'à un drapeau de subdivision dessiné : U+1F3F4, les balises d'un des
    /// `subdivisionFlags`, puis U+E007F. Ailleurs, ou en une autre suite, elle cacherait un texte que
    /// personne ne voit.
    static func tagsOnlyInFlags(_ points: [UInt32]) -> Bool {
        var scan = TagScan.text
        for point in points {
            scan = next(scan, point)
            if scan == .stray { return false }
        }
        return scan == .text || scan == .flag
    }

    private static func next(_ scan: TagScan, _ point: UInt32) -> TagScan {
        if flagTags.contains(point) {
            let ascii = Character(Unicode.Scalar(UInt8(truncatingIfNeeded: point - tagOffset)))
            switch scan {
            case .flag: return .tags(String(ascii))
            case .tags(let spec): return .tags(spec + String(ascii))
            case .text, .stray: return .stray
            }
        }
        if point == cancelTag {
            guard case .tags(let spec) = scan, subdivisionFlags.contains(spec) else { return .stray }
            return .text
        }
        if case .tags = scan { return .stray }
        return point == flagBase ? .flag : .text
    }
}
