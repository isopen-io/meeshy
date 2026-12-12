import Foundation

// MARK: - Un afficheur à segments allume les chiffres de son emplacement (#23630)
//
// Sur un afficheur, l'heure n'est pas écrite : elle est ALLUMÉE. Le dessin ne
// peint que les segments allumés ; le relevé a reconstitué les sept positions
// de chaque chiffre (a b c d e f g : haut, haut droit, bas droit, bas, bas
// gauche, haut gauche, milieu). Le film sans donnée retire les segments
// dessinés ; le client peint ceux de l'heure de l'emplacement (ou de l'heure
// qui court, pour un Instant parti en direct).
//
// Miroir de `CatalogueInstantDisplay` et `catalogueInstantDisplayLit()`
// (`packages/shared/types/sticker-catalogue-instants.ts`).

/// Un segment d'un chiffre, dans le repère du dessin. `pd` est `nil` pour une position éteinte dans le dessin.
public struct StickerCatalogueInstantSegment: Decodable, Equatable, Sendable {
    public let points: [[Double]]
    public let pd: String?
}

/// Un afficheur : son emplacement, l'heure qu'il montre, sa peinture, ses quatre chiffres de sept segments.
public struct StickerCatalogueInstantDisplay: Decodable, Equatable, Sendable {
    /// Les segments allumés de chaque chiffre, de 0 à 9. Miroir de `CATALOGUE_INSTANT_DIGIT_SEGMENTS`.
    public static let digitSegments = ["abcdef", "bc", "abdeg", "abcdg", "bcfg", "acdfg", "acdefg", "abc", "abcdefg", "abcdfg"]
    static let roles: [Character] = ["a", "b", "c", "d", "e", "f", "g"]

    public let slot: String
    /// L'heure que le dessin montre (« 23:59 ») : la valeur par défaut de l'emplacement.
    public let text: String
    public let layers: [StickerCatalogueInstantLayer]
    public let digits: [[StickerCatalogueInstantSegment]]

    /// Les quatre chiffres d'une heure, son zéro gardé : « 7h05 » s'écrit 0 7 0 5.
    public static func digits(of time: StickerCatalogueInstantClock.Time) -> [Int] {
        [time.hours / 10, time.hours % 10, time.minutes / 10, time.minutes % 10]
    }

    /// Les segments à allumer, chiffre par chiffre ; sans heure lisible, ceux de l'heure du dessin.
    /// Miroir de `catalogueInstantDisplayLit()`.
    public func lit(for value: String?) -> [[Bool]] {
        let time = value.flatMap(StickerCatalogueInstantClock.time(in:)) ?? StickerCatalogueInstantClock.time(in: text)
        let shown = time.map(Self.digits(of:)) ?? []
        return digits.indices.map { at -> [Bool] in
            let segments = at < shown.count ? Self.digitSegments[shown[at]] : ""
            return Self.roles.map { segments.contains($0) }
        }
    }
}
