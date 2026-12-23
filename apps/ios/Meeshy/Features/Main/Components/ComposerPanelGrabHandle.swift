import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La poignée du panneau d'ajout** (#21963, #26142). Le panneau SUIT LE DOIGT image par image (la hauteur est celle
/// que la barre lit dans `track`), et reste exactement où il s'arrête : ni palier, ni ressort, ni élan. Relâché tout
/// en bas, il se ferme.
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

    /// La photothèque que la Galerie devient ; `nil` : l'onglet grandit, sans se transformer.
    var library: ComposerPanelLibrary? = nil

    @GestureState private var isTouching = false
    /// L'en-tête de l'hôte, qui s'efface quand le panneau prend tout l'écran (#24592).
    @Environment(\.composerHostHeader) private var hostHeader

    var body: some View {
        VStack(spacing: MeeshySpacing.xxs) {
            capsule
            // L'onglet en entier (G3, #24358, #26142) : la poignée et le nom de l'onglet ; la photothèque a sa rangée.
            if let library {
                ComposerLibraryMorphBar(morph: library.morph, title: grown.title, color: color, onClose: onClose) {
                    returnToGrid(library)
                }
            } else if detent == .whole {
                Text(grown.title)
                    .lineLimit(1)
                    .font(MeeshyFont.relative(MeeshyFont.labelSize, weight: .semibold))
                    .foregroundStyle(color)
                    .padding(.top, MeeshySpacing.xs)
                    .padding(.bottom, MeeshySpacing.sm)
                    .accessibilityHidden(true)
                    .transition(.opacity)
            }
        }
            .frame(maxWidth: .infinity)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { library?.morph.measure(header: $0) }
            // Bande tactile confortable : 4 pt de haut ne s'attrapent pas.
            .contentShape(Rectangle().inset(by: -12))
            // `highPriority` : sans ça, le `DragGesture` global de
            // `expandedComposer` gagne l'arbitrage et le geste n'arrive jamais.
            .highPriorityGesture(handleDrag)
            .adaptiveOnChange(of: isTouching) { _, touching in
                guard !touching, drag.track.isDragging else { return }
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
                    drag.track.interrupt()
                    headerFollows()
                }
            }
            // Une détente posée d'ailleurs (clavier, page qui monte le panneau) ou le panneau fermé rendent l'en-tête.
            .adaptiveOnChange(of: detent) { _, _ in
                hideLibraryIfTooLow()
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) { headerFollows() }
            }
            .onAppear { headerFollows() }
            .onDisappear {
                library?.morph.reset()
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) { hostHeader?.cover.follow(0) }
            }
    }

    private var capsule: some View {
        ComposerPanelGrabCapsule(color: color, emphasis: 0.55)
            .frame(maxWidth: .infinity)
            .accessibilityElement()
            .accessibilityLabel(String(localized: "composer.a11y.panelHandle", defaultValue: "Poignée du panneau", bundle: .main))
            .accessibilityValue(Self.spokenDetent(detent, tabTitle: grown.title))
            // VoiceOver ne peut pas produire le glissé : il monte et descend d'une détente.
            .accessibilityAdjustableAction { direction in
                switch direction {
                case .increment: pose(step(up: true))
                case .decrement: pose(step(up: false))
                @unknown default: break
                }
            }
    }

    private func step(up: Bool) -> ComposerPanelDetent {
        guard let library else { return detents.step(from: detent, up: up) }
        return ComposerLibraryMorphLaw.step(from: detent, origin: library.morph.origin, up: up, in: detents)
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
            .onChanged { drag.track.drag($0.translation.height); headerFollows(); warmLibraryUp() }
            .onEnded { rest(translation: $0.translation.height) }
    }

    /// Au-delà de la grande hauteur, l'en-tête de l'hôte s'efface avec la hauteur, 1 pour 1 (#24592).
    private func headerFollows() {
        hostHeader?.cover.follow(ComposerPanelHostReach.headerYield(height: drag.track.height(from: detent, in: detents), in: detents))
    }

    /// Le clavier ou une page a posé le panneau sous les trois quarts : la grille y revient. Une photothèque lâchée
    /// juste au-dessus reste, quelle que soit la détente dont sa hauteur tient lieu.
    private func hideLibraryIfTooLow() {
        let resting = drag.track.restingHeight(for: detent, in: detents)
        guard let library, !ComposerLibraryMorphLaw.shows(height: resting, resting: resting, isShown: true, in: detents) else { return }
        library.morph.hide()
    }

    /// Le doigt approche des trois quarts de l'écran : la photothèque se monte avant d'avoir à paraître.
    private func warmLibraryUp() {
        guard let library, !library.morph.isMounted,
              ComposerLibraryMorphLaw.warmsUp(height: drag.track.height(from: detent, in: detents),
                                              resting: drag.track.restingHeight(for: detent, in: detents), in: detents)
        else { return }
        library.mount()
    }

    /// Le relâcher : la hauteur du doigt est gardée telle quelle ; dans le ressort, seul le contenu change
    /// (photothèque ou grille, rangée d'onglets).
    private func rest(translation: CGFloat) {
        let before = drag.track
        let resting = before.restingHeight(for: detent, in: detents)
        var track = before
        guard let band = track.release(from: detent, translation: translation, in: detents) else {
            meeshyWithMotion(.rise, reduceMotion: reduceMotion) { hostHeader?.cover.follow(0) }
            return onClose()
        }
        let shows = library.map {
            ComposerLibraryMorphLaw.shows(height: track.restingHeight(for: band, in: detents), resting: resting,
                                          isShown: $0.morph.isShown, in: detents)
        }
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            if let library, let shows, shows != library.morph.isShown {
                HapticFeedback.light()
                if shows {
                    library.mount()
                    library.morph.show(leaving: detent, before)
                } else {
                    library.morph.hide()
                }
            }
            drag.track = track
            detent = band
        }
        headerFollows()
    }

    /// Une hauteur posée sans doigt (VoiceOver) : la détente, dans le ressort du kit.
    private func pose(_ next: ComposerPanelDetent) {
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            if let library {
                if next == .whole {
                    library.mount()
                    library.morph.show(leaving: detent, drag.track)
                } else {
                    library.morph.hide()
                }
            }
            drag.track.forget()
            detent = next
            headerFollows()
        }
    }

    /// « Ajouter » : le choix part à l'hôte, et le panneau reprend sa forme d'avant la photothèque.
    private func returnToGrid(_ library: ComposerPanelLibrary) {
        library.morph.confirm(to: library.source)
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            drag.track = library.morph.originTrack
            detent = library.morph.origin
            headerFollows()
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
