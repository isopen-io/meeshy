import SwiftUI
import MeeshyUI

/// **La barre de saisie se fait petite au repos** (#25386, directive porteur) : sans focus, sans
/// contenu, sans prise, sans panneau ni bandeau, elle n'est plus qu'un champ compact au centre, flanqué de deux
/// boutons ronds qui flottent — (+) à gauche, le sticker à droite. Au focus, la plaque de verre paraît sous eux et
/// les rassemble en UN composant, sur toute la largeur.
nonisolated enum ComposerRestLaw {
    struct Context: Equatable, Sendable {
        /// Le champ a le focus, ou un menu de la ligne le retient.
        var engaged = false
        var hasContent = false
        var recording = false
        var panelOpen = false
        /// Une réponse, une modification ou un aperçu de pièces jointes accompagne le message.
        var accompanied = false
        /// Une bande se tient au-dessus de la ligne : emojis, durées, protection armée.
        var bandOpen = false
    }

    static func isAtRest(_ context: Context) -> Bool {
        !(context.engaged || context.hasContent || context.recording || context.panelOpen
          || context.accompanied || context.bandOpen)
    }

    /// Au repos, le champ prend au plus la moitié de la largeur offerte.
    static let fieldShare: CGFloat = 0.5

    /// Ce que la rangée pose de chaque côté du champ : (+), le sticker, leurs écarts et la marge de la rangée.
    static let sideControls: CGFloat = ComposerBarMetrics.controlSide + MeeshyControlSize.tapTarget + 2 * ComposerBarMetrics.rowSpacing + 2 * MeeshySpacing.sm

    /// Un bouton rond posé à côté du champ — caméra, micro — et son écart.
    static let besideDoor: CGFloat = MeeshyControlSize.tapTarget + ComposerBarMetrics.rowSpacing

    /// La largeur de la rangée : toute la place hors repos, ou tant qu'elle n'est pas mesurée.
    static func plateWidth(available: CGFloat, atRest: Bool, besideDoors: Int = 0) -> CGFloat {
        guard atRest, available > 0 else { return .infinity }
        return min(available, available * fieldShare + sideControls + CGFloat(besideDoors) * besideDoor)
    }
}

/// La plaque de verre de la barre : au repos elle s'efface et la rangée se resserre au centre ; au focus elle
/// paraît et la rangée prend toute la largeur, d'un seul mouvement `.morph` (`ComposerRestLaw`).
struct ComposerRestPlate<S: Shape>: ViewModifier {
    let atRest: Bool
    var besideDoors = 0
    let shape: S
    let tint: Color?

    @State private var available: CGFloat = 0

    func body(content: Content) -> some View {
        content
            .frame(maxWidth: ComposerRestLaw.plateWidth(available: available, atRest: atRest, besideDoors: besideDoors))
            .background {
                shape.fill(Color.clear)
                    .meeshyGlass(in: shape, tone: .theme, tint: tint)
                    .opacity(atRest ? 0 : 1)
                    .allowsHitTesting(false)
            }
            .frame(maxWidth: .infinity)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { available = $0 }
            .meeshyMotion(.morph, value: atRest)
    }
}
