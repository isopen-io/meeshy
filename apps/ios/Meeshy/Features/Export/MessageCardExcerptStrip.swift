import SwiftUI
import MeeshySDK
import MeeshyUI

/// **LE PASSAGE À EXPORTER** (#8979, #26087) — l'onde du son entier (une règle
/// pour une vidéo), et la fenêtre gardée entre deux poignées.
///
/// Le geste est PROGRESSIF et ANNULABLE (directive porteur 2026-08-30) : le bord
/// ou la fenêtre suit le doigt image par image, revenir en arrière le ramène, et
/// ce n'est qu'au lever du doigt que la carte se repeint sur le nouveau passage.
/// Un simple toucher centre la fenêtre là où il tombe. VoiceOver lit deux
/// curseurs, début et fin, qui avancent d'une seconde.
///
/// Le temps s'y lit de gauche à droite dans toutes les langues, comme l'onde
/// peinte sur la carte : une bande retournée en arabe placerait le début du
/// son à l'opposé de celui de la carte qu'elle découpe.
struct MessageCardExcerptStrip: View {
    let clip: ImagerClipOffer
    let law: ImagerClipLaw
    let total: Double
    let onSlide: (ImagerClipWindow) -> Void
    let onTrim: (ImagerClipWindow) -> Void

    @State private var live: ImagerClipWindow?
    @State private var grip: ImagerClipGrip?

    private static let bars = 56
    private static let height: CGFloat = 44
    private static let handleWidth: CGFloat = 12
    private static let voiceOverStep: Double = 1

    private var window: ImagerClipWindow { live ?? clip.window }

    var body: some View {
        VStack(spacing: MeeshySpacing.xxs) {
            GeometryReader { proxy in
                strip(width: proxy.size.width)
            }
            .frame(height: Self.height)
            HStack {
                Text(verbatim: MediaFormat.duration(window.start))
                Spacer(minLength: MeeshySpacing.sm)
                Text(verbatim: MediaFormat.duration(window.end))
            }
            .font(.caption2.weight(.semibold))
            .monospacedDigit()
            .foregroundStyle(.secondary)
            .accessibilityHidden(true)
        }
        .environment(\.layoutDirection, .leftToRight)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(MessageCardExportText.text("export.card.excerpt.label", "Passage exporté"))
    }

    private func strip(width: CGFloat) -> some View {
        let lower = x(window.start, width: width)
        let upper = x(window.end, width: width)
        return ZStack(alignment: .leading) {
            wave(width: width, kept: lower...max(lower, upper))
            RoundedRectangle(cornerRadius: MeeshyRadius.xs, style: .continuous)
                .fill(Color.primary.opacity(0.06))
                .overlay(
                    RoundedRectangle(cornerRadius: MeeshyRadius.xs, style: .continuous)
                        .strokeBorder(.tint, lineWidth: MeeshyBorder.strong)
                )
                .frame(width: max(Self.handleWidth, upper - lower), height: Self.height)
                .offset(x: lower)
                .accessibilityHidden(true)
            handle(.start, at: lower, width: width)
            handle(.end, at: upper, width: width)
        }
        .frame(width: width, height: Self.height, alignment: .leading)
        .contentShape(Rectangle())
        .gesture(drag(width: width))
    }

    private func wave(width: CGFloat, kept: ClosedRange<CGFloat>) -> some View {
        let step = width / CGFloat(Self.bars)
        return HStack(alignment: .center, spacing: 0) {
            ForEach(Array(clip.levels(Self.bars).enumerated()), id: \.offset) { index, level in
                Capsule()
                    .fill(kept.contains((CGFloat(index) + 0.5) * step) ? AnyShapeStyle(.tint) : AnyShapeStyle(Color.primary.opacity(0.22)))
                    .frame(width: max(MeeshyBorder.strong, step * 0.5), height: max(MeeshySpacing.xs, CGFloat(level) * (Self.height - MeeshySpacing.md)))
                    .frame(width: step)
            }
        }
        .accessibilityHidden(true)
    }

    /// Une poignée : un onglet plein au bord de la fenêtre, un curseur pour le lecteur d'écran.
    private func handle(_ edge: ImagerClipHandle, at x: CGFloat, width: CGFloat) -> some View {
        let seconds = edge == .start ? window.start : window.end
        return RoundedRectangle(cornerRadius: MeeshyRadius.xxs, style: .continuous)
            .fill(.tint)
            .frame(width: Self.handleWidth, height: Self.height)
            .overlay(Capsule().fill(Color(uiColor: .systemBackground)).frame(width: 2, height: Self.height * 0.36))
            .offset(x: min(max(0, x - Self.handleWidth / 2), max(0, width - Self.handleWidth)))
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(edge == .start
                ? MessageCardExportText.text("export.card.clip.start", "Début")
                : MessageCardExportText.text("export.card.clip.end", "Fin"))
            .accessibilityValue(Text(verbatim: MediaFormat.duration(seconds)))
            .accessibilityHint(MessageCardExportText.text("export.card.excerpt.hint", "Faites glisser pour choisir le passage"))
            .accessibilityIdentifier("imager.clip.\(edge.rawValue)")
            .accessibilityAdjustableAction { direction in
                switch direction {
                case .increment: onTrim(law.trimmed(clip.window, handle: edge, to: seconds + Self.voiceOverStep))
                case .decrement: onTrim(law.trimmed(clip.window, handle: edge, to: seconds - Self.voiceOverStep))
                @unknown default: break
                }
            }
    }

    private func drag(width: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 0)
            .onChanged { value in
                let held = grip ?? ImagerClipGrip.held(at: Double(value.startLocation.x), width: Double(width), window: clip.window, total: total)
                if grip == nil, held != .window { HapticFeedback.light() }
                grip = held
                live = held.moved(clip.window, by: seconds(value.translation.width, width: width), law: law)
            }
            .onEnded { value in
                let held = grip ?? .window
                let tapped = abs(value.translation.width) < MeeshySpacing.xs
                let next = tapped && held == .window
                    ? ImagerClipGrip.slid(clip.window, to: seconds(value.location.x, width: width) - clip.window.duration / 2, law: law)
                    : live ?? clip.window
                live = nil
                grip = nil
                commit(next, held: held)
            }
    }

    private func commit(_ next: ImagerClipWindow, held: ImagerClipGrip) {
        guard abs(next.start - clip.window.start) > 0.05 || abs(next.duration - clip.window.duration) > 0.05 else { return }
        held == .window ? onSlide(next) : onTrim(next)
    }

    private func x(_ seconds: Double, width: CGFloat) -> CGFloat {
        CGFloat(seconds / max(total, 0.001)) * width
    }

    private func seconds(_ x: CGFloat, width: CGFloat) -> Double {
        Double(x / max(width, 1)) * total
    }
}

/// « Lire l'extrait » : seul ce bouton observe le lecteur, la feuille ne se refait pas à chaque image.
struct ImagerListenButton: View {
    @ObservedObject var player: ImagerClipPlayer
    let isEnabled: Bool
    let listen: () -> Void

    var body: some View {
        Button {
            HapticFeedback.light()
            player.isPlaying ? player.stop() : listen()
        } label: {
            Image(systemName: player.isPlaying ? "pause.circle.fill" : "play.circle.fill")
                .font(.title)
                .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
                .contentShape(Rectangle())
        }
        .buttonStyle(MessageCardPressStyle())
        .foregroundStyle(.tint)
        .disabled(!isEnabled)
        .accessibilityLabel(player.isPlaying
            ? MessageCardExportText.text("export.card.clip.pause", "Pause")
            : MessageCardExportText.text("export.card.clip.listen", "Lire l’extrait"))
        .accessibilityIdentifier("imager.clip.listen")
    }
}

/// L'image que joue l'extrait, posée sur la carte — rien quand il se tait.
struct ImagerClipScreen: View {
    @ObservedObject var player: ImagerClipPlayer

    var body: some View {
        if let picture = player.picture {
            Image(decorative: picture, scale: 1)
                .resizable()
                .allowsHitTesting(false)
        }
    }
}
