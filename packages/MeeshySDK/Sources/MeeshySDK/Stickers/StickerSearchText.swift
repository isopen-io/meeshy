import Foundation

// MARK: - Le texte d'un sticker, normalisé (#22810)

/// **La normalisation qui fait se rencontrer un mot tapé et un mot-clé** —
/// miroir de `normalizeStickerText` (`packages/shared/utils/sticker-search.ts`),
/// éprouvé par les vecteurs partagés `fixtures/sticker-search`.
///
/// Minuscules, ligatures dépliées, accents et voyelles brèves arabes retirés,
/// et tout ce qui n'est ni une lettre, ni un chiffre, ni un pictogramme ramené
/// à UNE espace : « T’inquiète » et « t inquiete » se rencontrent.
///
/// L'ordre des étapes est celui du web, et il compte : les ligatures se
/// déplient AVANT la décomposition, donc « ǽ » garde son « æ ».
public enum StickerSearchText {

    public static func normalized(_ text: String) -> String {
        let lowered = text.lowercased()
        guard lowered.utf8.contains(where: { $0 >= 0x80 }) else { return spaced(lowered.unicodeScalars) }
        var unfolded = String.UnicodeScalarView()
        for scalar in lowered.unicodeScalars {
            switch scalar.value {
            case 0x153: unfolded.append(contentsOf: "oe".unicodeScalars)
            case 0xE6: unfolded.append(contentsOf: "ae".unicodeScalars)
            case 0xDF: unfolded.append(contentsOf: "ss".unicodeScalars)
            default: unfolded.append(scalar)
            }
        }
        return spaced(String(unfolded).decomposedStringWithCanonicalMapping.unicodeScalars)
    }

    /// Les mots d'un texte, une fois normalisé.
    public static func words(_ text: String) -> [String] {
        normalized(text).split(separator: " ").map(String.init)
    }

    /// Ce qui se garde reste, les signes retirés disparaissent sans laisser
    /// d'espace, et tout le reste devient une seule espace entre deux mots.
    private static func spaced(_ scalars: String.UnicodeScalarView) -> String {
        var kept = String.UnicodeScalarView()
        var gap = false
        for scalar in scalars where !isDroppedMark(scalar) {
            guard isKept(scalar) else {
                gap = true
                continue
            }
            if gap, !kept.isEmpty { kept.append(" ") }
            gap = false
            kept.append(scalar)
        }
        return String(kept)
    }

    /// Les signes combinants latins et grecs, les voyelles brèves arabes et le
    /// tatweel : retirés, sans couper le mot.
    static func isDroppedMark(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.value {
        case 0x300...0x36F, 0x64B...0x65F, 0x670, 0x640: return true
        default: return false
        }
    }

    static func isKept(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.properties.generalCategory {
        case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter,
             .decimalNumber, .letterNumber, .otherNumber:
            return true
        default:
            return isPictographic(scalar)
        }
    }

    /// `Extended_Pictographic` : un emoji compte comme un mot ; ses sélecteurs
    /// de variante, ses jonctions et ses teintes de peau, non.
    static func isPictographic(_ scalar: Unicode.Scalar) -> Bool {
        let value = scalar.value
        guard value >= pictographicBounds[0] else { return false }
        var low = 0
        var high = pictographicBounds.count / 2 - 1
        while low <= high {
            let middle = (low + high) / 2
            if value < pictographicBounds[middle * 2] {
                high = middle - 1
            } else if value > pictographicBounds[middle * 2 + 1] {
                low = middle + 1
            } else {
                return true
            }
        }
        return false
    }

    /// Les plages `Extended_Pictographic` d'Unicode 17.0, par paires début,
    /// fin. Le tableau est figé ici : le client ne dépend pas de la version
    /// d'Unicode de l'appareil.
    static let pictographicBounds: [UInt32] = [
        0xA9, 0xA9, 0xAE, 0xAE, 0x203C, 0x203C, 0x2049, 0x2049,
        0x2122, 0x2122, 0x2139, 0x2139, 0x2194, 0x2199, 0x21A9, 0x21AA,
        0x231A, 0x231B, 0x2328, 0x2328, 0x23CF, 0x23CF, 0x23E9, 0x23F3,
        0x23F8, 0x23FA, 0x24C2, 0x24C2, 0x25AA, 0x25AB, 0x25B6, 0x25B6,
        0x25C0, 0x25C0, 0x25FB, 0x25FE, 0x2600, 0x2604, 0x260E, 0x260E,
        0x2611, 0x2611, 0x2614, 0x2615, 0x2618, 0x2618, 0x261D, 0x261D,
        0x2620, 0x2620, 0x2622, 0x2623, 0x2626, 0x2626, 0x262A, 0x262A,
        0x262E, 0x262F, 0x2638, 0x263A, 0x2640, 0x2640, 0x2642, 0x2642,
        0x2648, 0x2653, 0x265F, 0x2660, 0x2663, 0x2663, 0x2665, 0x2666,
        0x2668, 0x2668, 0x267B, 0x267B, 0x267E, 0x267F, 0x2692, 0x2697,
        0x2699, 0x2699, 0x269B, 0x269C, 0x26A0, 0x26A1, 0x26A7, 0x26A7,
        0x26AA, 0x26AB, 0x26B0, 0x26B1, 0x26BD, 0x26BE, 0x26C4, 0x26C5,
        0x26C8, 0x26C8, 0x26CE, 0x26CF, 0x26D1, 0x26D1, 0x26D3, 0x26D4,
        0x26E9, 0x26EA, 0x26F0, 0x26F5, 0x26F7, 0x26FA, 0x26FD, 0x26FD,
        0x2702, 0x2702, 0x2705, 0x2705, 0x2708, 0x270D, 0x270F, 0x270F,
        0x2712, 0x2712, 0x2714, 0x2714, 0x2716, 0x2716, 0x271D, 0x271D,
        0x2721, 0x2721, 0x2728, 0x2728, 0x2733, 0x2734, 0x2744, 0x2744,
        0x2747, 0x2747, 0x274C, 0x274C, 0x274E, 0x274E, 0x2753, 0x2755,
        0x2757, 0x2757, 0x2763, 0x2764, 0x2795, 0x2797, 0x27A1, 0x27A1,
        0x27B0, 0x27B0, 0x27BF, 0x27BF, 0x2934, 0x2935, 0x2B05, 0x2B07,
        0x2B1B, 0x2B1C, 0x2B50, 0x2B50, 0x2B55, 0x2B55, 0x3030, 0x3030,
        0x303D, 0x303D, 0x3297, 0x3297, 0x3299, 0x3299, 0x1F004, 0x1F004,
        0x1F02C, 0x1F02F, 0x1F094, 0x1F09F, 0x1F0AF, 0x1F0B0, 0x1F0C0, 0x1F0C0,
        0x1F0CF, 0x1F0D0, 0x1F0F6, 0x1F0FF, 0x1F170, 0x1F171, 0x1F17E, 0x1F17F,
        0x1F18E, 0x1F18E, 0x1F191, 0x1F19A, 0x1F1AE, 0x1F1E5, 0x1F201, 0x1F20F,
        0x1F21A, 0x1F21A, 0x1F22F, 0x1F22F, 0x1F232, 0x1F23A, 0x1F23C, 0x1F23F,
        0x1F249, 0x1F25F, 0x1F266, 0x1F321, 0x1F324, 0x1F393, 0x1F396, 0x1F397,
        0x1F399, 0x1F39B, 0x1F39E, 0x1F3F0, 0x1F3F3, 0x1F3F5, 0x1F3F7, 0x1F3FA,
        0x1F400, 0x1F4FD, 0x1F4FF, 0x1F53D, 0x1F549, 0x1F54E, 0x1F550, 0x1F567,
        0x1F56F, 0x1F570, 0x1F573, 0x1F57A, 0x1F587, 0x1F587, 0x1F58A, 0x1F58D,
        0x1F590, 0x1F590, 0x1F595, 0x1F596, 0x1F5A4, 0x1F5A5, 0x1F5A8, 0x1F5A8,
        0x1F5B1, 0x1F5B2, 0x1F5BC, 0x1F5BC, 0x1F5C2, 0x1F5C4, 0x1F5D1, 0x1F5D3,
        0x1F5DC, 0x1F5DE, 0x1F5E1, 0x1F5E1, 0x1F5E3, 0x1F5E3, 0x1F5E8, 0x1F5E8,
        0x1F5EF, 0x1F5EF, 0x1F5F3, 0x1F5F3, 0x1F5FA, 0x1F64F, 0x1F680, 0x1F6C5,
        0x1F6CB, 0x1F6D2, 0x1F6D5, 0x1F6E5, 0x1F6E9, 0x1F6E9, 0x1F6EB, 0x1F6F0,
        0x1F6F3, 0x1F6FF, 0x1F7DA, 0x1F7FF, 0x1F80C, 0x1F80F, 0x1F848, 0x1F84F,
        0x1F85A, 0x1F85F, 0x1F888, 0x1F88F, 0x1F8AE, 0x1F8AF, 0x1F8BC, 0x1F8BF,
        0x1F8C2, 0x1F8CF, 0x1F8D9, 0x1F8FF, 0x1F90C, 0x1F93A, 0x1F93C, 0x1F945,
        0x1F947, 0x1F9FF, 0x1FA58, 0x1FA5F, 0x1FA6E, 0x1FAFF, 0x1FC00, 0x1FFFD,
    ]
}
