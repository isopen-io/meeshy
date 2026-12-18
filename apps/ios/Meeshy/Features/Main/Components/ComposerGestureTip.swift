import SwiftUI
import MeeshyUI

/// **L'astuce des appuis longs (G6, #24358).** À la première ouverture d'une
/// conversation, une carte dit les gestes cachés de la barre, une fois par
/// appareil. Elle part seule au bout de quelques secondes ; un toucher sur
/// elle, « Compris » ou un glissé vers le bas la ferme avant.
nonisolated enum ComposerGestureTip {
    /// Un geste caché et ce qu'il fait.
    struct Line: Equatable, Sendable {
        let symbol: String
        let key: String
    }

    static let storageKey = "composer.gestureTip.seen"

    /// L'ordre de la planche : (+), micro, baguette, emoji, @, puis le glissé qui réduit.
    static let lines: [Line] = [
        Line(symbol: "camera", key: "composer.gestureTip.plus"),
        Line(symbol: "mic", key: "composer.gestureTip.mic"),
        Line(symbol: "wand.and.stars", key: "composer.gestureTip.wand"),
        Line(symbol: "face.smiling", key: "composer.gestureTip.emoji"),
        Line(symbol: "at", key: "composer.gestureTip.mention"),
        Line(symbol: "chevron.down", key: "composer.gestureTip.fold")
    ]

    /// L'astuce se montre tant qu'elle n'a pas été vue sur cet appareil.
    static func shows(seen: Bool) -> Bool { !seen }

    /// Le temps de lire six lignes, puis la carte s'en va seule.
    static let displayDuration: Duration = .seconds(12)

    /// Sous VoiceOver, la carte attend qu'on la ferme : la lecture prend le temps qu'il faut.
    static func leavesAlone(voiceOver: Bool) -> Bool { !voiceOver }

    /// Au-delà de ce glissé vers le bas, ou d'un geste lancé qui l'atteindrait, la carte s'en va.
    static let swipeThreshold: CGFloat = 60
    static let flingThreshold: CGFloat = 120

    /// Relâchée avant le seuil, la carte revient ; vers le haut, rien ne se passe.
    static func swipeDismisses(translation: CGFloat, predicted: CGFloat) -> Bool {
        translation >= swipeThreshold || predicted >= flingThreshold
    }

    /// La carte suit le doigt vers le bas seulement.
    static func offset(translation: CGFloat) -> CGFloat { max(0, translation) }
}

/// La mémoire de l'appareil : vue une fois, l'astuce ne revient plus.
struct ComposerGestureTipMemory {
    let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) { self.defaults = defaults }

    var seen: Bool { defaults.bool(forKey: ComposerGestureTip.storageKey) }

    func markSeen() { defaults.set(true, forKey: ComposerGestureTip.storageKey) }
}

/// La carte, posée au-dessus de la barre de la conversation, à la couleur de la conversation.
/// « Compris » est en tête : il reste visible quelle que soit la taille du texte.
struct ComposerGestureTipCard: View {
    let accentColor: String
    let onDismiss: () -> Void

    private var tint: Color { Color(hex: accentColor) }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
            HStack(alignment: .firstTextBaseline, spacing: MeeshySpacing.sm) {
                Text(String(localized: "composer.gestureTip.title", defaultValue: "Les gestes de la barre", bundle: .main))
                    .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: MeeshySpacing.xs)
                Button(action: onDismiss) {
                    Text(String(localized: "composer.gestureTip.understood", defaultValue: "Compris", bundle: .main))
                        .font(MeeshyFont.relative(MeeshyFont.labelSize, weight: .semibold))
                        .foregroundStyle(tint)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            ForEach(ComposerGestureTip.lines, id: \.key) { line in
                Label {
                    Text(String(localized: String.LocalizationValue(line.key), bundle: .main))
                        .font(MeeshyFont.relative(MeeshyFont.labelSize))
                        .fixedSize(horizontal: false, vertical: true)
                } icon: {
                    Image(systemName: line.symbol).foregroundStyle(tint)
                }
            }
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.bottom, MeeshySpacing.md)
        .padding(.top, MeeshySpacing.xs)
        .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous))
        .contentShape(RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous))
        .onTapGesture(perform: onDismiss)
        .padding(.horizontal, MeeshySpacing.md)
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { onDismiss() }
        .accessibilityAction(.escape, onDismiss)
    }
}

/// Pose l'astuce AU-DESSUS de la barre, dans la pile et non par-dessus : elle ne peut ni la couvrir
/// ni passer sous le bord de l'écran. Vue, elle est retenue ; elle part seule, au toucher ou au glissé.
struct ComposerGestureTipHost: ViewModifier {
    let accentColor: String
    var memory = ComposerGestureTipMemory()
    @State private var shown = false
    @State private var drag: CGFloat = 0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver

    func body(content: Content) -> some View {
        VStack(spacing: MeeshySpacing.sm) {
            if shown {
                ComposerGestureTipCard(accentColor: accentColor) { dismiss() }
                    .offset(y: drag)
                    .gesture(swipe)
                    .transition(.opacity.combined(with: .move(edge: .bottom)))
            }
            content
        }
        .onAppear {
            guard ComposerGestureTip.shows(seen: memory.seen) else { return }
            memory.markSeen()
            meeshyWithMotion(.rise, reduceMotion: reduceMotion) { shown = true }
        }
        .task(id: shown) {
            guard shown, ComposerGestureTip.leavesAlone(voiceOver: voiceOver) else { return }
            do { try await Task.sleep(for: ComposerGestureTip.displayDuration) } catch { return }
            dismiss()
        }
    }

    /// Le glissé suit le doigt et reste annulable : relâchée avant le seuil, la carte revient.
    private var swipe: some Gesture {
        DragGesture(minimumDistance: 8)
            .onChanged { drag = ComposerGestureTip.offset(translation: $0.translation.height) }
            .onEnded { value in
                if ComposerGestureTip.swipeDismisses(translation: value.translation.height,
                                                     predicted: value.predictedEndTranslation.height) {
                    dismiss()
                } else {
                    meeshyWithMotion(.rise, reduceMotion: reduceMotion) { drag = 0 }
                }
            }
    }

    private func dismiss() {
        guard shown else { return }
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) { shown = false }
        drag = 0
    }
}
