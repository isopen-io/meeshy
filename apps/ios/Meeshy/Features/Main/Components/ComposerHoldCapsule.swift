import SwiftUI
import MeeshyUI

/// **Le doigt tient le micro : la rangée devient UNE longue barre de verre** (#24624).
///
/// Tant que le doigt maintient le micro, le (+), le champ et le bouton de droite
/// s'effacent sous une capsule translucide de toute la largeur : le point rouge
/// et le compteur, l'onde vivante, et au bord droit l'indice « Glisser pour
/// annuler » qui s'allume à mesure que le doigt s'en approche. Un reflet suit le
/// doigt image par image. Verrouillée (mains libres) ou relâchée, la prise rend
/// la rangée telle qu'elle était.
///
/// La loi décide, les vues lisent.
nonisolated enum ComposerHoldCapsuleLaw {

    /// À partir de cette part du chemin, l'indice passe à la corbeille : relâcher plus loin jette la prise.
    static let armedProgress: CGFloat = 0.75

    /// La capsule ne vit que pendant le maintien : verrouillée, envoyée ou annulée, la rangée revient.
    static func morphs(_ hold: RecordingGestureTrack) -> Bool {
        hold.isFingerDown && hold.phase == .holding
    }

    /// Le reflet se pose sous le doigt : sa position dans la capsule, de 0 à 1, bornée à ses bords.
    static func glowCentre(fingerX: CGFloat, capsule span: ClosedRange<CGFloat>) -> CGFloat {
        let width = span.upperBound - span.lowerBound
        guard width > 0 else { return 0.5 }
        return min(max((fingerX - span.lowerBound) / width, 0), 1)
    }

    /// La capsule naît du point où le doigt s'est posé, et y retourne.
    static func anchor(startX: CGFloat, rowSpan: ClosedRange<CGFloat>) -> UnitPoint {
        UnitPoint(x: glowCentre(fingerX: startX, capsule: rowSpan), y: 0.5)
    }

    static func hintSymbol(progress: CGFloat) -> String {
        progress >= armedProgress ? "trash.fill" : "xmark"
    }

    /// L'indice grandit d'au plus 15 % en approchant du bord.
    static func hintScale(progress: CGFloat) -> CGFloat {
        1 + 0.15 * min(max(progress, 0), 1)
    }
}

/// Pose la capsule sur la rangée pendant le maintien ; la rangée reste dans l'arbre, transparente, pour que le
/// champ garde son focus et la barre sa hauteur.
struct ComposerHoldCapsuleMorph: ViewModifier {
    let duration: TimeInterval
    let limit: TimeInterval?
    let levels: [CGFloat]?
    let accent: Color
    let textColor: Color
    let mutedColor: Color
    let reduceMotion: Bool

    @Environment(\.composerRecordingHold) private var hold

    func body(content: Content) -> some View {
        let morphed = ComposerHoldCapsuleLaw.morphs(hold)
        content
            .opacity(morphed ? 0 : 1)
            .overlay {
                if morphed {
                    ComposerHoldCapsule(hold: hold, duration: duration, limit: limit, levels: levels, accent: accent,
                                        textColor: textColor, mutedColor: mutedColor, reduceMotion: reduceMotion)
                        .transition(Self.transition(anchor: ComposerHoldCapsuleLaw.anchor(startX: hold.startX, rowSpan: hold.rowSpan),
                                                    reduceMotion: reduceMotion))
                }
            }
            .meeshyMotion(.morph, value: morphed)
    }

    /// La capsule s'étire depuis le doigt jusqu'aux deux bords ; sous « Réduire les animations », un fondu seul.
    static func transition(anchor: UnitPoint, reduceMotion: Bool) -> AnyTransition {
        guard !reduceMotion else { return .opacity }
        return AnyTransition.modifier(active: ComposerHoldStretch(scaleX: 0.2, anchor: anchor),
                                      identity: ComposerHoldStretch(scaleX: 1, anchor: anchor))
            .combined(with: .opacity)
    }
}

private struct ComposerHoldStretch: ViewModifier {
    let scaleX: CGFloat
    let anchor: UnitPoint

    func body(content: Content) -> some View {
        content.scaleEffect(x: scaleX, y: 1, anchor: anchor)
    }
}

/// La longue barre du maintien : compteur, onde, indice d'annulation, et le reflet sous le doigt.
struct ComposerHoldCapsule: View {
    let hold: RecordingGestureTrack
    let duration: TimeInterval
    let limit: TimeInterval?
    let levels: [CGFloat]?
    let accent: Color
    let textColor: Color
    let mutedColor: Color
    let reduceMotion: Bool

    static let accessibilityID = "composer.holdCapsule"

    @State private var span: ClosedRange<CGFloat> = 0...0
    @State private var twinkles = false

    private var wave: [Double] {
        ComposerVoiceBandLaw.levels(levels?.map { Double($0) }, reduceMotion: reduceMotion)
    }

    var body: some View {
        let progress = hold.cancelProgress
        HStack(spacing: MeeshySpacing.sm) {
            ComposerRecordingTimer(duration: duration, limit: limit, isRecording: true, timerColor: textColor)
            waveform
            cancelHint(progress)
        }
        .padding(.leading, MeeshySpacing.md)
        .padding(.trailing, MeeshySpacing.sm)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background { glow(progress) }
        .meeshyGlass(in: Capsule(), tone: .theme, tint: accent.opacity(0.18))
        .onGeometryChange(for: ClosedRange<CGFloat>.self) { proxy in
            let frame = proxy.frame(in: .global)
            return frame.minX...max(frame.minX, frame.maxX)
        } action: { span = $0 }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(Self.accessibilityID)
    }

    private var waveform: some View {
        let values = wave
        return ComposerRecordingWaveShape(levels: ComposerWaveLevels(values))
            .fill(accent.opacity(0.85))
            .animation(reduceMotion ? nil : .linear(duration: 0.08), value: values)
            .frame(maxWidth: .infinity)
            .frame(height: 20)
            .layoutPriority(-1)
            .accessibilityHidden(true)
    }

    private func cancelHint(_ progress: CGFloat) -> some View {
        // Seule l'icône grandit : l'indice garde sa place, et l'onde ne passe jamais sous son texte.
        let symbol = Image(systemName: ComposerHoldCapsuleLaw.hintSymbol(progress: progress))
            .font(.body.weight(.semibold))
            .scaleEffect(ComposerHoldCapsuleLaw.hintScale(progress: progress))
        return ViewThatFits(in: .horizontal) {
            HStack(spacing: MeeshySpacing.xxs) {
                Text(Self.hintLabel)
                    .font(.footnote.weight(.semibold))
                    .lineLimit(1)
                symbol
            }
            symbol
        }
        .foregroundStyle(progress >= ComposerHoldCapsuleLaw.armedProgress ? MeeshyColors.error : mutedColor)
        .opacity(0.6 + 0.4 * Double(progress))
        .padding(.leading, MeeshySpacing.xs)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Self.hintLabel)
    }

    /// Le reflet sous le doigt, qui scintille doucement ; la capsule rougit vers le bord d'annulation.
    private func glow(_ progress: CGFloat) -> some View {
        let centre = UnitPoint(x: ComposerHoldCapsuleLaw.glowCentre(fingerX: hold.fingerX, capsule: span), y: 0.5)
        return ZStack {
            Capsule().fill(MeeshyColors.error.opacity(0.28 * Double(progress)))
            RadialGradient(colors: [accent.opacity(0.55), accent.opacity(0)], center: centre, startRadius: 0, endRadius: 72)
                .opacity(twinkles ? 1 : 0.6)
                .animation(reduceMotion ? nil : .easeInOut(duration: 0.9).repeatForever(autoreverses: true), value: twinkles)
            RadialGradient(colors: [Color.white.opacity(0.35), Color.white.opacity(0)], center: centre, startRadius: 0, endRadius: 22)
        }
        .clipShape(Capsule())
        .allowsHitTesting(false)
        .accessibilityHidden(true)
        .onAppear { twinkles = !reduceMotion }
    }

    static var hintLabel: String {
        String(localized: "composer.recording.slideToCancel", defaultValue: "Glisser pour annuler", bundle: .main)
    }
}
