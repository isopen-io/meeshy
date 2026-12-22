import Foundation

/// **La recette de K57 en VALEURS** : la pastille de suppression posée au coin
/// d'une tuile. Un rond de 14, une croix de 8, un fond noir à 55 % et une cible
/// de 44 qui ne change pas l'encombrement (#25840).
public nonisolated struct MeeshyDeleteDotRecipe: Sendable, Equatable {

    public static let diameter: Double = 14
    public static let glyphSize: Double = 8
    public static let fillOpacity: Double = 0.55
    public static let tapTarget: Double = 44
    public static let glyph = "xmark"
    /// L'écart entre la croix et le bord du rond.
    public static let glyphPadding: Double = 2

    public let diameter: Double
    public let glyphSize: Double
    public let glyphPadding: Double
    public let fillOpacity: Double
    public let tapTarget: Double

    /// Ce que la cible déborde du rond, de chaque côté : jamais négatif.
    public var hitOutset: Double {
        max((tapTarget - diameter) / 2, 0)
    }

    public static func resolve() -> MeeshyDeleteDotRecipe {
        MeeshyDeleteDotRecipe(diameter: diameter,
                              glyphSize: glyphSize,
                              glyphPadding: glyphPadding,
                              fillOpacity: fillOpacity,
                              tapTarget: tapTarget)
    }
}
