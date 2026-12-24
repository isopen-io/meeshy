import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La poignée du panneau d'ajout** (#21963, #26142, #26178). Le panneau suit le doigt image par image ; passé 10 % de
/// course il change de forme d'une seule animation (`ComposerPanelMotion`). Relâché tout en bas, il se ferme.
struct ComposerPanelGrabHandle: View {
    let stage: ComposerPanelStage
    let color: Color
    let onClose: () -> Void

    @Environment(\.composerHostHeader) private var hostHeader

    private var motion: ComposerPanelMotion { ComposerPanelMotion(stage: stage, cover: hostHeader?.cover, onClose: onClose) }

    var body: some View {
        capsule
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { stage.library?.morph.measure(header: $0) }
            // Bande tactile confortable : 4 pt de haut ne s'attrapent pas.
            .contentShape(Rectangle().inset(by: -12))
            .meeshyPanelHandle(motion.handle)
            // Une détente posée d'ailleurs (clavier, page qui monte le panneau) ou le panneau fermé rendent l'en-tête.
            .adaptiveOnChange(of: stage.detent) { _, _ in motion.detentChanged() }
            .onAppear { motion.headerFollows() }
            .onDisappear { motion.leave() }
    }

    private var capsule: some View {
        ComposerPanelGrabCapsule(color: color, emphasis: 0.55)
            .frame(maxWidth: .infinity)
            .accessibilityElement()
            .accessibilityLabel(String(localized: "composer.a11y.panelHandle", defaultValue: "Poignée du panneau", bundle: .main))
            .accessibilityValue(Self.spokenDetent(stage.detent, tabTitle: stage.grown.title))
            // VoiceOver ne peut pas produire le glissé : il monte et descend d'une détente.
            .accessibilityAdjustableAction { direction in
                switch direction {
                case .increment: motion.step(up: true)
                case .decrement: motion.step(up: false)
                @unknown default: break
                }
            }
    }

    static func spokenDetent(_ detent: ComposerPanelDetent, tabTitle: String) -> String {
        switch detent {
        case .compact: return String(localized: "composer.panel.detent.compact", defaultValue: "Compact", bundle: .main)
        case .medium: return String(localized: "composer.panel.detent.medium", defaultValue: "Moyen", bundle: .main)
        case .large: return String(localized: "composer.panel.detent.large", defaultValue: "Grand", bundle: .main)
        case .whole: return tabTitle
        }
    }
}

/// Ce que la poignée sait de la photothèque que la Galerie devient : son état, l'hôte qui la sert, la sélection de la
/// grille qui y paraît cochée.
struct ComposerPanelLibrary {
    let morph: ComposerLibraryMorph
    let source: ComposerInlineLibrary
    let selection: [String]

    @MainActor func mount() { morph.mount(source, selection: selection) }
}

/// **Le doigt sur la poignée, hors de la barre** (#22694). À 120 Hz, chaque
/// image du glissé écrit ici ; la barre (2 400 lignes) et le panneau, dont le
/// pager rejoue le constructeur de chaque onglet, ne se réévaluent pas. Seul
/// `ComposerPanelSizedFrame` observe la boîte : il ne refait que le cadre.
@MainActor
final class ComposerPanelDrag: ObservableObject {
    @Published var track = ComposerPanelHandleTrack()
    /// La photothèque que la Galerie devient (#26142), portée par le même doigt.
    let library = ComposerLibraryMorph()
    /// Le doigt a lancé un changement de forme : il n'agit plus jusqu'au prochain toucher (#26178).
    var isLaunched = false

    nonisolated deinit {}
}

/// La hauteur du panneau : celle de sa détente, sous le doigt pendant le
/// glissé, étirée pendant le relais vers la photothèque.
struct ComposerPanelSizedFrame: ViewModifier {
    @ObservedObject var drag: ComposerPanelDrag
    let detent: ComposerPanelDetent
    let detents: ComposerPanelDetents
    /// La hauteur étirée du relais vers la photothèque, `nil` hors relais.
    let libraryExpansion: CGFloat?
    let yields: Bool
    /// La hauteur que laisse le clavier d'un champ DU panneau ; `nil` quand aucun champ du panneau ne l'a.
    var keyboardCap: CGFloat? = nil

    func body(content: Content) -> some View {
        let resting = libraryExpansion ?? drag.track.height(from: detent, in: detents)
        content.modifier(ComposerPanelFrame(resting: keyboardCap.map { min($0, resting) } ?? resting, yields: yields))
    }
}

/// La hauteur du panneau quand un de SES champs tient le clavier : elle suit
/// le clavier VIVANT, pour que la barre, le panneau et le clavier tiennent
/// sous l'en-tête de l'écran (#22866). Hors focus, `ComposerPanelSizedFrame` seul.
struct ComposerPanelKeyboardSizedFrame: ViewModifier {
    @ObservedObject var keyboard: KeyboardObserver
    @ObservedObject var drag: ComposerPanelDrag
    let detent: ComposerPanelDetent
    let detents: ComposerPanelDetents
    let libraryExpansion: CGFloat?
    let yields: Bool
    let fieldFocused: Bool
    let safeAreaBottom: CGFloat

    func body(content: Content) -> some View {
        let field = ComposerPanelHeightLaw.fieldKeyboardHeight(live: keyboard.height, lastKnown: keyboard.lastKnownHeight)
        content.modifier(ComposerPanelSizedFrame(
            drag: drag, detent: detent, detents: detents, libraryExpansion: libraryExpansion, yields: yields,
            keyboardCap: fieldFocused ? detents.height(detent, besideKeyboard: field, safeAreaBottom: safeAreaBottom) : nil))
    }
}
