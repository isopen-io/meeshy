import Foundation

/// Le gabarit qu'un sticker déclare pour sa taille en conversation. Un sticker
/// qui ne dit rien est `medium`.
public enum StickerGauge: String, Sendable, Codable, CaseIterable {
    case small
    case medium
    case large
}

/// **La taille d'un sticker en conversation (#22875)** — elle dépend du
/// sticker, et la fusion de deux moitiés est le plus grand.
///
/// Miroir Swift de `stickerDisplaySide` (`packages/shared/utils/sticker-size.ts`) ;
/// `StickerSizeVectorTests` rejoue le fichier de vecteurs commun
/// (`packages/shared/fixtures/sticker-size/sticker-size.vectors.json`). Les deux
/// lois font les mêmes opérations dans le même ordre, pour arrondir pareil.
///
/// Une fusion ignore le gabarit de ses moitiés. Sur un écran étroit, elle est
/// ramenée à la part de largeur qui revient à un sticker, et TOUS les stickers
/// rétrécissent du même rapport : la fusion reste la plus grande à toute
/// largeur. Sur un écran large, rien ne grandit au-delà de son gabarit.
public enum StickerSizeLaw {

    /// Le côté d'un sticker `medium` quand la largeur ne contraint rien.
    public static let unit: Double = 200

    public static let fusionRatio: Double = 1.4

    /// La part de la largeur de la conversation que le plus grand sticker peut occuper.
    public static let widthShare: Double = 0.78

    public static func ratio(of gauge: StickerGauge) -> Double {
        switch gauge {
        case .small: return 0.75
        case .medium: return 1
        case .large: return 1.2
        }
    }

    /// Le côté du sticker, un entier de points.
    public static func side(
        gauge: StickerGauge?,
        fused: Bool,
        conversationWidth: Double,
        unit: Double = StickerSizeLaw.unit
    ) -> Double {
        guard conversationWidth > 0, unit > 0, unit.isFinite else { return 0 }
        let ratio = fused ? fusionRatio : Self.ratio(of: gauge ?? .medium)
        let scale = min(1, (conversationWidth * widthShare) / (unit * fusionRatio))
        return (unit * ratio * scale).rounded()
    }
}
