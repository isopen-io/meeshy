import Foundation

// MARK: - La valeur saisie choisit le dessin de son palier (#23608)
//
// Une ÉCHELLE est une famille de dessins qui montrent la même donnée à des
// paliers différents : la pile se vide et rougit, le thermomètre monte et passe
// du bleu au rouge. La valeur saisie choisit le dessin de son palier ; le texte
// s'écrit ensuite par-dessus, dans le style de ce dessin.
//
// Miroir de `CatalogueInstantScale` et `catalogueInstantDrawn()`
// (`packages/shared/types/sticker-catalogue-instants.ts`).

/// Un palier : le dessin (`fait-main.batterie-pile-1`), et la valeur qu'il montre.
/// Un palier sans nombre (« en charge ») se choisit par son texte.
public struct StickerCatalogueInstantStep: Decodable, Equatable, Sendable {
    public let id: String
    public let value: Double?
    public let text: String

    public init(id: String, value: Double?, text: String) {
        self.id = id
        self.value = value
        self.text = text
    }
}

/// Une échelle : tous ses paliers écrivent la donnée dans le MÊME emplacement.
public struct StickerCatalogueInstantScale: Decodable, Equatable, Sendable {
    public let datum: String
    public let slot: String
    /// Dans l'ordre des valeurs, les paliers sans nombre à la fin.
    public let steps: [StickerCatalogueInstantStep]

    public init(datum: String, slot: String, steps: [StickerCatalogueInstantStep]) {
        self.datum = datum
        self.slot = slot
        self.steps = steps
    }

    /// Le palier qui montre cette valeur : la valeur la plus proche (à égalité,
    /// la plus basse), ou le texte saisi ; `nil` si aucun palier ne la dit.
    public func step(for value: String) -> StickerCatalogueInstantStep? {
        guard let number = Self.number(in: value) else {
            let typed = Self.folded(value)
            return steps.first { Self.folded($0.text) == typed }
        }
        return steps.reduce(nil) { (best: StickerCatalogueInstantStep?, step) in
            guard let candidate = step.value else { return best }
            guard let kept = best?.value else { return step }
            return abs(candidate - number) < abs(kept - number) ? step : best
        }
    }

    /// Le nombre qu'une valeur commence par écrire (« -5° », « −2 °C », « 87 % », « 12,5 km »).
    /// Miroir de `catalogueInstantNumber()`.
    public static func number(in value: String) -> Double? {
        var rest = Substring(value).drop(while: \.isWhitespace)
        let negative = rest.first == "-" || rest.first == "−"
        if negative { rest = rest.dropFirst().drop(while: \.isWhitespace) }
        let whole = rest.prefix(while: isDigit)
        guard !whole.isEmpty else { return nil }
        let after = rest.dropFirst(whole.count)
        let fraction = after.first == "." || after.first == "," ? after.dropFirst().prefix(while: isDigit) : ""
        guard let magnitude = Double(fraction.isEmpty ? String(whole) : "\(whole).\(fraction)") else { return nil }
        return negative ? -magnitude : magnitude
    }

    private static func isDigit(_ character: Character) -> Bool {
        character.isASCII && character.isNumber
    }

    private static func folded(_ text: String) -> String {
        text.precomposedStringWithCanonicalMapping
            .lowercased(with: Locale(identifier: "fr"))
            .split(whereSeparator: \.isWhitespace)
            .joined(separator: " ")
    }
}
