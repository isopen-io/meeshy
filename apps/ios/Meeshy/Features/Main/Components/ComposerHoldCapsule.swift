import SwiftUI
import MeeshyUI

/// **Le doigt tient le micro : la bande d'onde et la rangée deviennent UNE plaque de verre** (#24624, #24717).
///
/// Tant que le doigt maintient le micro et que la prise tourne, la bande d'onde,
/// le (+), le champ et le bouton de droite s'effacent sous une plaque translucide
/// de toute la largeur : en haut, le spectre d'un seul tenant, peint du grave à
/// l'aigu comme le talkie, et « ● 0:04 » posé PAR-DESSUS en son centre ; en bas,
/// « ↑ 🔒 » à gauche et « Glisser pour annuler » à droite, qui s'allume à mesure
/// que le doigt s'en approche. Un reflet suit le doigt image par image.
/// Verrouillée (mains libres) ou relâchée, la prise rend la bande et la rangée.
///
/// La loi décide, les vues lisent.
nonisolated enum ComposerHoldCapsuleLaw {

    /// À partir de cette part du chemin, l'indice passe à la corbeille : relâcher plus loin jette la prise.
    static let armedProgress: CGFloat = 0.75

    /// La plaque ne vit que pendant le maintien : verrouillée, envoyée ou annulée, la rangée revient.
    static func morphs(_ hold: RecordingGestureTrack) -> Bool {
        hold.isFingerDown && hold.phase == .holding
    }

    /// Et seulement une fois la prise lancée : la bande d'onde est là, la plaque la couvre avec la rangée (#24717).
    static func morphs(_ hold: RecordingGestureTrack, recording: Bool) -> Bool {
        recording && morphs(hold)
    }

    /// Une plaque haute de la bande et de la rangée : un rayon de panneau, jamais une capsule ovale.
    static let plate = RoundedRectangle(cornerRadius: MeeshyRadius.xxl, style: .continuous)

    /// La plaque se pose dans les marges de la colonne : celles de la bande en haut, de la rangée sur les côtés et en bas.
    static let plateInsets = EdgeInsets(top: MeeshySpacing.xs, leading: MeeshySpacing.sm,
                                        bottom: MeeshySpacing.smPlus, trailing: MeeshySpacing.sm)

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

/// Pose la plaque sur la bande et la rangée pendant le maintien ; elles restent dans l'arbre, transparentes, pour que
/// le champ garde son focus et la barre sa hauteur.
struct ComposerHoldCapsuleMorph: ViewModifier {
    let isRecording: Bool
    let duration: TimeInterval
    let limit: TimeInterval?
    let levels: [CGFloat]?
    let accent: Color
    let textColor: Color
    let mutedColor: Color
    let reduceMotion: Bool

    @Environment(\.composerRecordingHold) private var hold

    func body(content: Content) -> some View {
        let morphed = ComposerHoldCapsuleLaw.morphs(hold, recording: isRecording)
        content
            .opacity(morphed ? 0 : 1)
            .overlay {
                if morphed {
                    ComposerHoldCapsule(hold: hold, duration: duration, limit: limit, levels: levels, accent: accent,
                                        textColor: textColor, mutedColor: mutedColor, reduceMotion: reduceMotion)
                        .padding(ComposerHoldCapsuleLaw.plateInsets)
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

/// La plaque translucide du maintien : le spectre et « ● 0:04 » par-dessus en haut, « vers le haut pour garder »
/// à gauche et « glisser pour annuler » à droite en bas, le reflet qui scintille sous le doigt.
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

    var body: some View {
        let progress = hold.cancelProgress
        VStack(spacing: 0) {
            ZStack {
                ComposerVoiceSpectrum(levels: levels, reduceMotion: reduceMotion)
                ComposerVoiceCounter(duration: duration, limit: limit, textColor: textColor) { ComposerRecordingDot() }
            }
            .overlay(alignment: .bottom) { ComposerVoiceProgress(duration: duration, limit: limit, textColor: textColor) }
            .frame(height: ComposerVoiceBandLaw.height)
            .padding(.horizontal, MeeshySpacing.md)
            HStack(spacing: MeeshySpacing.sm) {
                lockHint(hold.lockProgress)
                Spacer(minLength: MeeshySpacing.sm)
                cancelHint(progress)
            }
            .padding(.leading, MeeshySpacing.md)
            .padding(.trailing, MeeshySpacing.sm)
            .frame(maxHeight: .infinity)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background { glow(progress) }
        .meeshyGlass(in: ComposerHoldCapsuleLaw.plate, tone: .theme, tint: accent.opacity(0.18))
        .onGeometryChange(for: ClosedRange<CGFloat>.self) { proxy in
            let frame = proxy.frame(in: .global)
            return frame.minX...max(frame.minX, frame.maxX)
        } action: { span = $0 }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(Self.accessibilityID)
    }

    private func lockHint(_ progress: CGFloat) -> some View {
        HStack(spacing: MeeshySpacing.xxs) {
            Image(systemName: "chevron.up").font(.caption.weight(.bold))
            Image(systemName: "lock.fill").font(.footnote.weight(.semibold))
        }
        .foregroundStyle(progress > 0 ? accent : mutedColor)
        .opacity(0.6 + 0.4 * Double(progress))
        .offset(y: -6 * progress)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Self.lockLabel)
    }

    private func cancelHint(_ progress: CGFloat) -> some View {
        // Seule l'icône grandit : l'indice garde sa place sous le spectre.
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

    /// Le reflet sous le doigt, qui scintille doucement ; la plaque rougit vers le bord d'annulation.
    private func glow(_ progress: CGFloat) -> some View {
        let centre = UnitPoint(x: ComposerHoldCapsuleLaw.glowCentre(fingerX: hold.fingerX, capsule: span), y: 0.5)
        return ZStack {
            ComposerHoldCapsuleLaw.plate.fill(MeeshyColors.error.opacity(0.28 * Double(progress)))
            RadialGradient(colors: [accent.opacity(0.55), accent.opacity(0)], center: centre, startRadius: 0, endRadius: 72)
                .opacity(twinkles ? 1 : 0.6)
                .animation(reduceMotion ? nil : .easeInOut(duration: 0.9).repeatForever(autoreverses: true), value: twinkles)
            RadialGradient(colors: [Color.white.opacity(0.35), Color.white.opacity(0)], center: centre, startRadius: 0, endRadius: 22)
        }
        .clipShape(ComposerHoldCapsuleLaw.plate)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
        .onAppear { twinkles = !reduceMotion }
    }

    static var lockLabel: String {
        String(localized: "composer.recording.slideUpToKeep", defaultValue: "Glisser vers le haut pour garder", bundle: .main)
    }

    static var hintLabel: String {
        String(localized: "composer.recording.slideToCancel", defaultValue: "Glisser pour annuler", bundle: .main)
    }
}
