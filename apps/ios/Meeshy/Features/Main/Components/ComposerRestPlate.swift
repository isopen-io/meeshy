import SwiftUI
import MeeshyUI

/// **Le repos de la barre de saisie** (#25386, #25553) : sans focus, sans contenu, sans prise, sans panneau ni
/// bandeau, ses boutons ronds flottent autour du champ, sans plaque. Au focus, la plaque de verre paraît sous eux et
/// les rassemble en UN composant. Le champ garde toute la largeur restante dans les deux états.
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
