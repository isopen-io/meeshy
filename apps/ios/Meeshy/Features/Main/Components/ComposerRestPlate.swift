import SwiftUI
import MeeshyUI

/// **La barre de saisie se fait petite au repos** (#25386, directive porteur) : sans focus, sans
/// contenu, sans prise, sans panneau ni bandeau, elle n'est plus qu'un champ compact au centre, et deux
/// boutons ronds flottent aux bords — (+) à gauche, le sticker à droite (#25491). Au focus, la plaque de verre paraît sous eux et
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

    /// Au repos, le champ prend cette part de la place laissée entre (+) et le sticker, posés aux bords (#25491).
    static let fieldShare: CGFloat = 0.7

    /// La largeur du champ : toute sa place hors repos, ou tant qu'elle n'est pas mesurée.
    static func fieldWidth(slot: CGFloat, atRest: Bool) -> CGFloat {
        guard atRest, slot > 0 else { return .infinity }
        return slot * fieldShare
    }
}

/// Au repos, le champ se resserre au centre de sa place pendant que (+) et le sticker restent aux bords (#25491).
struct ComposerRestField: ViewModifier {
    let atRest: Bool

    @State private var slot: CGFloat = 0

    func body(content: Content) -> some View {
        content
            .frame(maxWidth: ComposerRestLaw.fieldWidth(slot: slot, atRest: atRest))
            .frame(maxWidth: .infinity)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { slot = $0 }
            .meeshyMotion(.morph, value: atRest)
    }
}

/// La plaque de verre de la barre : au repos elle s'efface ; au focus elle paraît sous la rangée, d'un seul
/// mouvement `.morph` (`ComposerRestLaw`).
struct ComposerRestPlate<S: Shape>: ViewModifier {
    let atRest: Bool
    let shape: S
    let tint: Color?

    func body(content: Content) -> some View {
        content
            .background {
                shape.fill(Color.clear)
                    .meeshyGlass(in: shape, tone: .theme, tint: tint)
                    .opacity(atRest ? 0 : 1)
                    .allowsHitTesting(false)
            }
            .meeshyMotion(.morph, value: atRest)
    }
}
