import SwiftUI

extension AnyTransition {
    /// #3927 — apparition/disparition en tourbillon : grossit en tournant à
    /// l'arrivée, rétrécit en tournant en SENS INVERSE au départ. Sert chaque
    /// contenu de l'emplacement d'envoi de la barre (bouton d'envoi, emojis
    /// rapides, cadre à mots), quel que soit celui qui entre ou sort.
    static var composerTourbillon: AnyTransition {
        .asymmetric(
            insertion: .modifier(
                active: TourbillonEffect(scale: ComposerSlotMotion.startScale, rotation: .degrees(-ComposerSlotMotion.rotationDegrees), opacity: 0),
                identity: TourbillonEffect(scale: 1, rotation: .zero, opacity: 1)
            ),
            removal: .modifier(
                active: TourbillonEffect(scale: ComposerSlotMotion.startScale, rotation: .degrees(ComposerSlotMotion.rotationDegrees), opacity: 0),
                identity: TourbillonEffect(scale: 1, rotation: .zero, opacity: 1)
            )
        )
    }
}

struct TourbillonEffect: ViewModifier {
    let scale: CGFloat
    let rotation: Angle
    let opacity: Double

    func body(content: Content) -> some View {
        content
            .scaleEffect(scale)
            .rotationEffect(rotation)
            .opacity(opacity)
    }
}
