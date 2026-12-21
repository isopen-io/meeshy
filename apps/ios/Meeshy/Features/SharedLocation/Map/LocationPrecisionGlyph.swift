import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La précision en un signe** (#24948) : un grand cercle pour la ville, un petit pour le quartier, un point pour
/// l'exact. La forme dit la taille de la zone montrée, sans un mot.
nonisolated enum LocationPrecisionGlyphLaw {
    /// Le côté du cadre : les trois signes s'alignent, quelle que soit la précision.
    static let side: CGFloat = 16

    static func diameter(for precision: SharedLocationPrecision) -> CGFloat {
        switch precision {
        case .city: return 16
        case .neighborhood: return 10
        case .exact: return 5
        }
    }

    /// Le point exact est plein ; une zone n'est qu'un contour.
    static func isFilled(_ precision: SharedLocationPrecision) -> Bool { precision == .exact }
}

struct LocationPrecisionGlyph: View {
    let precision: SharedLocationPrecision
    let tint: Color

    var body: some View {
        let diameter = LocationPrecisionGlyphLaw.diameter(for: precision)
        ZStack {
            if LocationPrecisionGlyphLaw.isFilled(precision) {
                Circle().fill(tint)
            } else {
                Circle().strokeBorder(tint, lineWidth: 1.5)
            }
        }
        .frame(width: diameter, height: diameter)
        .frame(width: LocationPrecisionGlyphLaw.side, height: LocationPrecisionGlyphLaw.side)
        .accessibilityElement()
        .accessibilityLabel(LocationMapCopy.precisionPill(precision))
    }
}
