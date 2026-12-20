import SwiftUI
import MeeshyUI

// MARK: - Le voile du menu d'un message, qu'on lit au travers (#25182)

/// Retour porteur (#25182) : « que le flou de fond soit moins prononcé
/// pour pouvoir lire le texte du contenu arrière ». Le menu d'un message
/// rejoint la loi de l'aperçu d'une conversation (#17316) : voile LÉGER — un
/// assombrissement discret, aucune matière système — et un flou de quelques
/// points posé sur le fil lui-même. Réduire la transparence garde son repli
/// (`LongPressVeilLaw.dim`).
nonisolated enum MessageMenuVeil {
    static let weight: LongPressVeilWeight = .light

    static func backdropBlurRadius(menuIsOpen: Bool) -> CGFloat {
        menuIsOpen ? LongPressVeilLaw.backdropBlurRadius(weight: weight) : 0
    }
}

/// Le fil se floute de quelques points sous le menu ouvert. Posé AVANT
/// l'overlay du menu, qui reste net.
struct BlurredUnderMessageMenu: ViewModifier {
    let isOpen: Bool

    func body(content: Content) -> some View {
        content
            .blur(radius: MessageMenuVeil.backdropBlurRadius(menuIsOpen: isOpen))
            .meeshyMotion(.rise, value: isOpen)
    }
}
