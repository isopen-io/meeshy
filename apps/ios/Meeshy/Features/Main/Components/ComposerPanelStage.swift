import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Ce que la barre fait faire au panneau d'ajout sans doigt** (#26155) : se replier à la hauteur du clavier. La
/// hauteur laissée par le doigt s'efface dès qu'une autre est posée.
@MainActor
struct ComposerPanelStage {
    let drag: ComposerPanelDrag
    @Binding var detent: ComposerPanelDetent
    let detents: ComposerPanelDetents
    /// Le nom de l'onglet que la poignée agrandit, dit par VoiceOver.
    let grownTitle: String
    let reduceMotion: Bool

    /// Le panneau a déjà la hauteur du clavier : rien à replier.
    var restsOnKeyboardHeight: Bool {
        abs(drag.track.restingHeight(for: detent, in: detents) - detents.compact) < 1
    }

    func foldToKeyboardHeight() {
        guard !restsOnKeyboardHeight else { return }
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            drag.track.forget()
            detent = .compact
        }
    }

    /// Panneau → clavier sans saut : replié d'abord sur la compacte (`ComposerPanelKeyboardHandoff`), puis le clavier.
    func handToKeyboard(stillOpen: @escaping @MainActor () -> Bool, reveal: @escaping @MainActor () -> Void) {
        let rise = reduceMotion ? 0 : MeeshyMotionRecipe.resolve(token: .rise).durationMilliseconds
        let delay = ComposerPanelKeyboardHandoff.foldDelay(folded: restsOnKeyboardHeight, riseMilliseconds: rise)
        guard delay > 0 else { return reveal() }
        foldToKeyboardHeight()
        Task { @MainActor in
            guard await cancellableSleep(for: .seconds(delay)), stillOpen() else { return }
            reveal()
        }
    }
}

/// La poignée que tire toute la zone de titre (#26178), et le défilement d'une page qui agrandit le panneau.
struct ComposerPanelPull: ViewModifier {
    let stage: ComposerPanelStage
    let onClose: () -> Void
    @Environment(\.composerHostHeader) private var hostHeader

    func body(content: Content) -> some View {
        let motion = ComposerPanelMotion(stage: stage, cover: hostHeader?.cover, onClose: onClose)
        content
            .environment(\.meeshyPanelHandle, motion.handle)
            .environment(\.meeshyPanelScrollPull, motion.scrollPull)
            .environment(\.composerPanelRevealBar, motion.revealBar)
    }
}
