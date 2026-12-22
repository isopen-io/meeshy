import SwiftUI
import MeeshyUI

/// **La plaque du composer** (#25896) — UN verre pour tout ce qui se pose sur
/// la scène ou sous elle : options, frise, bandes, rails, menu. Dense, parce
/// qu'une plaque porte du texte sur n'importe quelle photo ; teintée du plateau
/// quand elle en vient. Le verre posé DEDANS ne reçoit pas de seconde matière
/// (`meeshyGlassIsNested`).
struct ComposerScenePlate: ViewModifier {
    let cornerRadius: CGFloat
    var tint: Color?

    func body(content: Content) -> some View {
        content.meeshyGlass(in: RoundedRectangle(cornerRadius: cornerRadius, style: .continuous),
                            tone: .deep, density: .dense, tint: tint)
    }
}
