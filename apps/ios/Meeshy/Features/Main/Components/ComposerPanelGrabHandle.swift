import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La poignée du panneau d'ajout** (#21963, #22694) : elle porte le panneau
/// entre ses trois détentes. Le panneau SUIT LE DOIGT image par image (la
/// hauteur est celle que la barre lit dans `track`) ; au relâcher,
/// `ComposerPanelDetents.settle` choisit la détente ou la fermeture, et le
/// ressort du kit pose la hauteur. La photothèque complète ne passe plus par
/// elle : « Toute la photothèque » vit dans la page (#22694).
struct ComposerPanelGrabHandle: View {
    /// Le doigt, tenu hors de la barre : seul `ComposerPanelSizedFrame` l'observe.
    let drag: ComposerPanelDrag
    @Binding var detent: ComposerPanelDetent
    let detents: ComposerPanelDetents
    /// L'onglet ouvert : c'est lui que la poignée agrandit, et son nom qu'elle porte alors (#26142).
    let grown: ComposerGrownTab
    let color: Color
    let reduceMotion: Bool
    let onClose: () -> Void

    @GestureState private var isTouching = false
    /// L'en-tête de l'hôte, qui s'efface quand le panneau prend tout l'écran (#24592).
    @Environment(\.composerHostHeader) private var hostHeader

    var body: some View {
        VStack(spacing: MeeshySpacing.xxs) {
            ComposerPanelGrabCapsule(color: color, emphasis: 0.55)
            // L'onglet en entier (G3, #24358, #26142) : la poignée et le nom de l'onglet, rien d'autre.
            if detent == .whole {
                Text(grown.title)
                    .lineLimit(1)
                    .font(MeeshyFont.relative(MeeshyFont.labelSize, weight: .semibold))
                    .foregroundStyle(color)
                    .accessibilityHidden(true)
                    .transition(.opacity)
            }
        }
            .frame(maxWidth: .infinity)
            // Bande tactile confortable : 4 pt de haut ne s'attrapent pas.
            .contentShape(Rectangle().inset(by: -12))
            // `highPriority` : sans ça, le `DragGesture` global de
            // `expandedComposer` gagne l'arbitrage et le geste n'arrive jamais.
            .highPriorityGesture(handleDrag)
            .adaptiveOnChange(of: isTouching) { _, touching in
                guard !touching, drag.track != ComposerPanelHandleTrack() else { return }
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
                    drag.track.interrupt()
                    hostHeader?.cover.follow(ComposerPanelHostReach.headerYield(settled: detent))
                }
            }
            // Une détente posée d'ailleurs (clavier, page qui monte le panneau) ou le panneau fermé rendent l'en-tête.
            .adaptiveOnChange(of: detent) { _, settled in
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
                    hostHeader?.cover.follow(ComposerPanelHostReach.headerYield(settled: settled))
                }
            }
            .onAppear { hostHeader?.cover.follow(ComposerPanelHostReach.headerYield(settled: detent)) }
            .onDisappear { meeshyWithMotion(.rise, reduceMotion: reduceMotion) { hostHeader?.cover.follow(0) } }
            .accessibilityElement()
            .accessibilityLabel(String(localized: "composer.a11y.panelHandle", defaultValue: "Poignée du panneau", bundle: .main))
            .accessibilityValue(Self.spokenDetent(detent, tabTitle: grown.title))
            // VoiceOver ne peut pas produire le glissé : il monte et descend d'une détente.
            .accessibilityAdjustableAction { direction in
                switch direction {
                case .increment: settle(.detent(detents.step(from: detent, up: true)))
                case .decrement: settle(.detent(detents.step(from: detent, up: false)))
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

    private var handleDrag: some Gesture {
        DragGesture(minimumDistance: 10, coordinateSpace: .global)
            .updating($isTouching) { _, touching, _ in touching = true }
            .onChanged { drag.track.drag($0.translation.height); headerFollowsFinger() }
            .onEnded { value in
                var settled = drag.track
                let outcome = settled.release(from: detent, translation: value.translation.height,
                                              predicted: value.predictedEndTranslation.height, in: detents)
                settle(outcome, releasing: settled)
            }
    }

    /// Au-delà de la grande hauteur, l'en-tête de l'hôte s'efface sous le doigt, 1 pour 1 (#24592).
    private func headerFollowsFinger() {
        hostHeader?.cover.follow(ComposerPanelHostReach.headerYield(height: drag.track.height(from: detent, in: detents), in: detents))
    }

    /// Le panneau continue de monter, la photothèque prolonge le geste ; caché dessous, il reprend la grande hauteur.
    private func handToLibrary() {
        guard let open = grown.openLibrary else { return }
        open()
        Task { @MainActor in
            guard await cancellableSleep(for: .seconds(ComposerGrownTab.coveredDelay)), detent == .whole else { return }
            detent = .large
        }
    }

    /// La hauteur sous le doigt et la détente choisie se posent dans UN ressort :
    /// le panneau part de là où le doigt l'a laissé, sans repasser par l'ancienne détente.
    private func settle(_ outcome: ComposerPanelSettle, releasing released: ComposerPanelHandleTrack? = nil) {
        switch outcome {
        case .detent(let next):
            if next != detent { HapticFeedback.light() }
            let opensLibrary = ComposerGrownTab.reachesTop(from: detent, to: next)
            meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
                if let released { drag.track = released }
                detent = next
                hostHeader?.cover.follow(ComposerPanelHostReach.headerYield(settled: next))
            }
            if opensLibrary { handToLibrary() }
        case .close:
            if let released { drag.track = released }
            meeshyWithMotion(.rise, reduceMotion: reduceMotion) { hostHeader?.cover.follow(0) }
            onClose()
        }
    }
}

/// **Le doigt sur la poignée, hors de la barre** (#22694). À 120 Hz, chaque
/// image du glissé écrit ici ; la barre (2 400 lignes) et le panneau, dont le
/// pager rejoue le constructeur de chaque onglet, ne se réévaluent pas. Seul
/// `ComposerPanelSizedFrame` observe la boîte : il ne refait que le cadre.
@MainActor
final class ComposerPanelDrag: ObservableObject {
    @Published var track = ComposerPanelHandleTrack()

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
