import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Ce que la barre fait faire au panneau d'ajout sans doigt** (#26142, #26155) : devenir la photothèque depuis une
/// porte, se replier à la hauteur du clavier. La hauteur laissée par le doigt s'efface dès qu'une autre est posée.
@MainActor
struct ComposerPanelStage {
    let drag: ComposerPanelDrag
    @Binding var detent: ComposerPanelDetent
    let detents: ComposerPanelDetents
    let grown: ComposerGrownTab
    /// L'hôte qui sait recevoir le choix de la photothèque ; `nil`, l'onglet grandit tel quel.
    let source: ComposerInlineLibrary?
    /// Ce que la grille a de coché, retrouvé coché dans la photothèque.
    let selection: [String]
    let reduceMotion: Bool

    var library: ComposerPanelLibrary? {
        guard grown.becomesLibrary, let source else { return nil }
        return ComposerPanelLibrary(morph: drag.library, source: source, selection: selection)
    }

    /// Une porte de la photothèque (tuile « + ») transforme le panneau, comme la poignée ; `false`, l'hôte ouvre la feuille.
    func becomesLibrary(preselecting ids: [String]) -> Bool {
        guard let library, detents.offered.contains(.whole) else { return false }
        library.morph.mount(library.source, selection: ids)
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            library.morph.remember(leaving: detent, drag.track)
            library.morph.show()
            drag.track.forget()
            detent = .whole
        }
        return true
    }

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

/// La photothèque posée sur le contenu du panneau, quand l'onglet peut le devenir, et la poignée que tire toute la zone
/// de titre (#26178).
struct ComposerLibraryMorphStage: ViewModifier {
    let stage: ComposerPanelStage
    let onClose: () -> Void
    @Environment(\.composerHostHeader) private var hostHeader

    func body(content: Content) -> some View {
        let motion = ComposerPanelMotion(stage: stage, cover: hostHeader?.cover, onClose: onClose)
        content.overlay {
            if let library = stage.library {
                ComposerLibraryMorphLayer(morph: library.morph, library: library, wholeHeight: stage.detents.height(.whole),
                                          motion: motion)
            }
        }
        .environment(\.composerLibraryMorph, stage.drag.library)
        .environment(\.meeshyPanelHandle, motion.handle)
        .environment(\.meeshyPanelScrollPull, motion.scrollPull)
    }
}

private struct ComposerLibraryMorphKey: EnvironmentKey {
    static let defaultValue: ComposerLibraryMorph? = nil
}

extension EnvironmentValues {
    var composerLibraryMorph: ComposerLibraryMorph? {
        get { self[ComposerLibraryMorphKey.self] }
        set { self[ComposerLibraryMorphKey.self] = newValue }
    }
}

/// Une page recouverte par la photothèque ne se lit plus à VoiceOver : elle reste montée dessous, on ne la voit pas.
struct ComposerPageUnderLibrary: ViewModifier {
    @Environment(\.composerLibraryMorph) private var morph

    func body(content: Content) -> some View {
        if let morph {
            Covered(morph: morph) { content }
        } else {
            content
        }
    }

    private struct Covered<Page: View>: View {
        @ObservedObject var morph: ComposerLibraryMorph
        @ViewBuilder let page: () -> Page

        var body: some View { page().accessibilityHidden(morph.isShown) }
    }
}
