import SwiftUI
import MeeshyUI

/// **L'astuce des appuis longs (G6, #24358).** À la première ouverture d'une
/// conversation, une carte dit les gestes cachés de la barre, une fois par
/// appareil ; « Compris » la ferme pour de bon.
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
}

/// La mémoire de l'appareil : vue une fois, l'astuce ne revient plus.
struct ComposerGestureTipMemory {
    let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) { self.defaults = defaults }

    var seen: Bool { defaults.bool(forKey: ComposerGestureTip.storageKey) }

    func markSeen() { defaults.set(true, forKey: ComposerGestureTip.storageKey) }
}

/// La carte, posée au-dessus de la barre de la conversation, à la couleur de la conversation.
struct ComposerGestureTipCard: View {
    let accentColor: String
    let onDismiss: () -> Void

    private var tint: Color { Color(hex: accentColor) }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            Text(String(localized: "composer.gestureTip.title", defaultValue: "Les gestes de la barre", bundle: .main))
                .font(MeeshyFont.relative(MeeshyFont.headlineSize, weight: .semibold))
                .accessibilityAddTraits(.isHeader)
            ForEach(ComposerGestureTip.lines, id: \.key) { line in
                Label {
                    Text(String(localized: String.LocalizationValue(line.key), bundle: .main))
                        .font(MeeshyFont.relative(MeeshyFont.bodySize))
                        .fixedSize(horizontal: false, vertical: true)
                } icon: {
                    Image(systemName: line.symbol).foregroundStyle(tint)
                }
            }
            MeeshyButton(String(localized: "composer.gestureTip.understood", defaultValue: "Compris", bundle: .main),
                         kind: .primary, size: .s44, width: .fill, tint: tint, action: onDismiss)
        }
        .padding(MeeshySpacing.lg)
        .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous))
        .padding(.horizontal, MeeshySpacing.md)
        .accessibilityElement(children: .contain)
    }
}

/// Monte l'astuce au-dessus de la barre à la première ouverture, puis s'efface.
struct ComposerGestureTipHost: ViewModifier {
    let accentColor: String
    var memory = ComposerGestureTipMemory()
    @State private var shown = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content
            .overlay(alignment: .top) {
                if shown {
                    ComposerGestureTipCard(accentColor: accentColor) { dismiss() }
                        .alignmentGuide(.top) { $0[.bottom] + MeeshySpacing.sm }
                        .transition(.opacity.combined(with: .move(edge: .bottom)))
                }
            }
            .onAppear {
                guard ComposerGestureTip.shows(seen: memory.seen) else { return }
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) { shown = true }
            }
    }

    private func dismiss() {
        memory.markSeen()
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) { shown = false }
    }
}
