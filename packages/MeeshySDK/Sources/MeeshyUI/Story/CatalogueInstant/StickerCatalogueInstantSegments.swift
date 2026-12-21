import SwiftUI
import MeeshySDK

// MARK: - Les segments d'un afficheur du catalogue, allumés à l'heure de l'emplacement (#23630)

/// **Les segments allumés d'un afficheur**, prêts à peindre dans le repère du
/// dessin, avec la peinture du dessin. Une fonction des valeurs reçues : rien
/// ne se compose dans la boucle de dessin.
struct StickerCatalogueInstantSegments {
    let paths: [Path]
    let layers: [StickerCatalogueInstantLayer]

    static func of(_ instant: StickerCatalogueInstant, slots: [String: String]) -> StickerCatalogueInstantSegments? {
        guard let display = instant.display else { return nil }
        let lit = display.lit(for: slots[display.slot])
        let paths: [Path] = zip(display.digits, lit).flatMap { digit, on in
            zip(digit, on).compactMap { segment, isLit -> Path? in
                let points = segment.points.compactMap { $0.count == 2 ? CGPoint(x: $0[0], y: $0[1]) : nil }
                guard isLit, points.count >= 3 else { return nil }
                var path = Path()
                path.addLines(points)
                path.closeSubpath()
                return path
            }
        }
        return StickerCatalogueInstantSegments(paths: paths, layers: display.layers)
    }
}
