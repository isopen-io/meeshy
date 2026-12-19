import Foundation

/// **L'accent posé sur un média** (#21166, #21165) — miroir Swift d'`accentOnMedia`
/// (`packages/shared/utils/accent-on-media.ts`). Sur la face d'une carte de publication, un like, un favori ou
/// une vue déjà faits se marquent par un LISERÉ à l'accent de la conversation autour du glyphe blanc ; ce liseré
/// tient 3:1 contre le blanc (WCAG 1.4.11). Un accent qui tient garde sa teinte, sinon il est mêlé au noir du
/// plus PETIT pas qui atteint 3:1. Rend `#RRGGBB` majuscule ; une entrée qui n'est pas `#RRGGBB` (dièse
/// facultatif) rend le noir. Rejoue `packages/shared/fixtures/accent-on-media.vectors.json`.
public enum AccentOnMedia {
    public static let minimumContrast = 3.0
    public static let step = 0.02

    private static let black = "000000"
    private static let white = "FFFFFF"

    public static func hex(_ hex: String) -> String {
        guard let accent = bare(hex) else { return "#" + black }
        let steps = (0...Int((1 / step).rounded(.up))).map { min(1, Double($0) * step) }
        let legible = steps
            .map { $0 == 0 ? accent : mix(accent, black, $0) }
            .first { contrast($0, white) >= minimumContrast }
        return "#" + (legible ?? black)
    }

    private static func bare(_ hex: String) -> String? {
        let trimmed = hex.trimmingCharacters(in: .whitespacesAndNewlines)
        let value = trimmed.hasPrefix("#") ? String(trimmed.dropFirst()) : trimmed
        guard value.count == 6, value.allSatisfy(\.isHexDigit) else { return nil }
        return value.uppercased()
    }

    private static func channels(_ hex: String) -> [Double] {
        let value = UInt32(hex, radix: 16) ?? 0
        return [16, 8, 0].map { Double((value >> UInt32($0)) & 0xFF) }
    }

    private static func mix(_ from: String, _ to: String, _ t: Double) -> String {
        let a = channels(from), b = channels(to)
        let mixed = (0..<3).map { Int((a[$0] + (b[$0] - a[$0]) * t).rounded()) }
        return String(format: "%02X%02X%02X", mixed[0], mixed[1], mixed[2])
    }

    private static func luminance(_ hex: String) -> Double {
        let linear = channels(hex).map { c -> Double in
            let s = c / 255
            return s <= 0.03928 ? s / 12.92 : pow((s + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
    }

    private static func contrast(_ a: String, _ b: String) -> Double {
        let la = luminance(a), lb = luminance(b)
        return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)
    }
}
