import Foundation

// MARK: - « Ton texte » se répartit sur les lignes de son contenant (#23609)
//
// « Touche pas à / mon frère » : le texte saisi se coupe entre deux mots sur
// les lignes du dessin, au plus près de la largeur de chacune.
//
// Miroir de `CatalogueInstantFlow` et `catalogueInstantFlow()`
// (`packages/shared/types/sticker-catalogue-instants.ts`).

/// La part d'un texte réparti sur plusieurs lignes : la ligne écrit la part
/// `index`, et chaque ligne porte les largeurs de toutes, dans l'ordre du dessin.
public struct StickerCatalogueInstantFlow: Decodable, Equatable, Sendable {
    public let index: Int
    public let widths: [Double]

    public init(index: Int, widths: [Double]) {
        self.index = index
        self.widths = widths
    }

    /// La part de cette ligne dans le texte saisi.
    public func piece(of value: String) -> String {
        let pieces = Self.pieces(of: value, widths: widths)
        return pieces.indices.contains(index) ? pieces[index] : ""
    }

    /// Un texte coupé entre deux mots sur des lignes de ces largeurs : la coupe retenue est celle dont la ligne la
    /// plus pleine, rapportée à sa largeur, l'est le moins ; à égalité, la première trouvée. Un texte de moins de
    /// mots que de lignes en met un par ligne, depuis la première.
    static func pieces(of value: String, widths: [Double]) -> [String] {
        let words = value.split(whereSeparator: \.isWhitespace).map(String.init)
        guard !widths.isEmpty else { return [] }
        guard words.count > widths.count else {
            return widths.indices.map { words.indices.contains($0) ? words[$0] : "" }
        }
        let cuts = [0] + best(words: words, widths: widths, from: 0, at: 0).breaks + [words.count]
        return widths.indices.map { words[cuts[$0]..<cuts[$0 + 1]].joined(separator: " ") }
    }

    private static func fill(_ words: [String], _ range: Range<Int>, width: Double) -> Double {
        Double(words[range].joined(separator: " ").unicodeScalars.count) / max(width, 1)
    }

    private static func best(words: [String], widths: [Double], from: Int, at: Int) -> (worst: Double, breaks: [Int]) {
        guard at < widths.count - 1 else { return (worst: fill(words, from..<words.count, width: widths[at]), breaks: []) }
        let last = words.count - (widths.count - at - 1)
        return ((from + 1)...last).reduce((worst: Double.infinity, breaks: [Int]())) { kept, end -> (worst: Double, breaks: [Int]) in
            let rest = best(words: words, widths: widths, from: end, at: at + 1)
            let worst = max(fill(words, from..<end, width: widths[at]), rest.worst)
            return worst < kept.worst ? (worst: worst, breaks: [end] + rest.breaks) : kept
        }
    }
}
