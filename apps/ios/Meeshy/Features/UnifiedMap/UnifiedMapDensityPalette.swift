import Foundation
import MeeshySDK
import MeeshyUI

/// LA TEINTE D'UNE CELLULE DE DENSITÉ (#21324, planche « couche Publications »). Une teinte par type, mêlée selon la
/// part de chaque type allumé, d'autant plus vive que la zone est fournie ; sous l'effectif minimal, un neutre qui ne
/// penche vers aucun type. « Quelle couleur pour quelle zone » est une décision de produit : elle vit dans l'app.
///
/// `nonisolated` : des fonctions pures, lues par la carte comme par les témoins.
nonisolated enum UnifiedMapDensityPalette {

    struct Tint: Hashable, Sendable {
        let red: Double
        let green: Double
        let blue: Double
        let alpha: Double
    }

    /// L'opacité d'une zone sous le seuil : visible, jamais plus vive qu'une zone typée.
    static let neutralAlpha = 0.22
    /// Le pas des parts dans un seau : un quart.
    static let shareSteps = 4.0
    /// Le nombre de paliers de vivacité d'un seau.
    static let intensitySteps = 4.0

    static func color(of kind: PublicationKind) -> Tint {
        switch kind {
        case .post: return components(hex: MeeshyColors.publicationPostHex)
        case .reel: return components(hex: MeeshyColors.publicationReelHex)
        case .story: return components(hex: MeeshyColors.publicationStoryHex)
        }
    }

    /// La teinte exacte de ce qu'une cellule peint.
    static func tint(_ paint: UnifiedMapDensityPaint) -> Tint {
        guard case let .typed(shares, intensity) = paint else {
            let grey = components(hex: MeeshyColors.publicationNeutralHex)
            return Tint(red: grey.red, green: grey.green, blue: grey.blue, alpha: neutralAlpha)
        }
        let weight = shares.values.reduce(0, +)
        guard weight > 0 else { return tint(.neutral) }
        let mixed = PublicationKind.allCases.reduce(Tint(red: 0, green: 0, blue: 0, alpha: 1)) { sum, kind in
            let share = (shares[kind] ?? 0) / weight
            let hue = color(of: kind)
            return Tint(red: sum.red + hue.red * share, green: sum.green + hue.green * share,
                        blue: sum.blue + hue.blue * share, alpha: 1)
        }
        return Tint(red: mixed.red, green: mixed.green, blue: mixed.blue,
                    alpha: UnifiedMapDensity.vividness(intensity: intensity))
    }

    /// La teinte du SEAU d'une cellule : les parts ramenées au quart, la vivacité à son palier supérieur. Deux cellules
    /// presque pareilles partagent un seau, donc un calque : le nombre de calques reste borné quel que soit le nombre
    /// de cellules.
    static func bucket(_ paint: UnifiedMapDensityPaint) -> Tint {
        guard case let .typed(shares, intensity) = paint else { return tint(.neutral) }
        let level = max(1, (min(1, max(0, intensity)) * intensitySteps).rounded(.up)) / intensitySteps
        return tint(.typed(shares: steppedShares(shares), intensity: level))
    }

    /// Les parts ramenées au pas, leur somme gardée entière (plus fort reste) : le nombre de mélanges possibles est
    /// fini et petit.
    private static func steppedShares(_ shares: [PublicationKind: Double]) -> [PublicationKind: Double] {
        let weight = shares.values.reduce(0, +)
        guard weight > 0 else { return shares }
        let scaled = PublicationKind.allCases.enumerated().map { rank, kind -> SteppedShare in
            let value = (shares[kind] ?? 0) / weight * shareSteps
            return SteppedShare(kind: kind, rank: rank, whole: value.rounded(.down), rest: value - value.rounded(.down))
        }
        let missing = Int((shareSteps - scaled.map { $0.whole }.reduce(0, +)).rounded())
        let promoted = Set(
            scaled
                .sorted { $0.rest == $1.rest ? $0.rank < $1.rank : $0.rest > $1.rest }
                .prefix(max(0, missing))
                .map { $0.kind }
        )
        return Dictionary(uniqueKeysWithValues: scaled.map { share in
            (share.kind, (share.whole + (promoted.contains(share.kind) ? 1 : 0)) / shareSteps)
        })
    }

    private struct SteppedShare {
        let kind: PublicationKind
        let rank: Int
        let whole: Double
        let rest: Double
    }

    /// Les composantes d'un hexadécimal « RRGGBB », opaques ; une valeur illisible rend le noir.
    static func components(hex: String) -> Tint {
        let value = UInt32(hex, radix: 16) ?? 0
        return Tint(red: Double((value >> 16) & 0xFF) / 255, green: Double((value >> 8) & 0xFF) / 255,
                    blue: Double(value & 0xFF) / 255, alpha: 1)
    }
}

/// LE DÉGRADÉ DIFFUS (#21420) : une cellule ne se peint pas en carré net mais en halo, plein au centre et éteint au
/// bord, qui déborde sur ses voisines. Deux cellules voisines se fondent : la carte se lit comme une nappe de chaleur,
/// pas comme une mosaïque. Le cœur garde sa teinte et la portée reste sous la cellule : chaque zone se lit comme un
/// lieu, jamais comme un voile uniforme (#21558).
nonisolated enum UnifiedMapDensityDiffusion {

    struct Stop: Equatable, Sendable {
        let location: Double
        let alpha: Double
    }

    /// La portée d'un halo, en côtés de cellule depuis son centre. Au-delà d'une demi-cellule, les voisines se
    /// recouvrent.
    static let reachInCells = 0.75

    static func reachDegrees(cellDegrees: Double) -> Double {
        cellDegrees * reachInCells
    }

    /// Du centre au bord : la teinte entière, puis sa décroissance jusqu'à rien.
    static func stops(alpha: Double) -> [Stop] {
        [
            Stop(location: 0, alpha: alpha),
            Stop(location: 0.4, alpha: alpha * 0.92),
            Stop(location: 0.75, alpha: alpha * 0.45),
            Stop(location: 1, alpha: 0),
        ]
    }
}
