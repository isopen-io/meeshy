import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Au viseur, l'état parle à UN endroit à la fois** (OPUS-19, CAM-9, doc 08 § R4).
///
/// Quatre messages peuvent vouloir la parole ensemble : la prise qui s'écrit et
/// son chrono, le retardateur qui compte, l'alerte thermique et la phrase du geste.
/// L'ordre est fixe — enregistrement > retardateur > alerte thermique > astuce —
/// et rien ne parle quand tout va bien.
///
/// Les deux premiers gardent leur place (option recommandée de la décision) : la
/// puce du chrono dans la rangée haute, le grand compte au centre, qui se lit de
/// loin pour une photo de groupe. Les deux autres se rendent dans UNE capsule sous
/// la rangée haute (`ComposerCaptureStatusCapsule`), et se taisent dès qu'un
/// message plus prioritaire parle ailleurs.
nonisolated enum ComposerCaptureStatusLine {

    nonisolated enum Message: Equatable, Sendable {
        /// La prise s'écrit, ou des segments attendent : la puce du chrono parle.
        case recording(elapsed: TimeInterval)
        /// Le retardateur compte : le grand chiffre au centre parle.
        case timer(remaining: Int)
        /// L'aperçu est simplifié parce que l'appareil chauffe.
        case thermal
        /// La phrase du geste, tant qu'aucune prise n'a été faite.
        case hint

        /// La capsule ne porte que ce qui n'a pas déjà sa place au viseur.
        var showsInCapsule: Bool {
            switch self {
            case .recording, .timer: return false
            case .thermal, .hint: return true
            }
        }
    }

    /// Le seul message qui parle, par priorité fixe ; `nil` quand tout va bien.
    static func message(recording: Bool, elapsed: TimeInterval, timerRemaining: Int?,
                        thermal: Bool, hint: Bool) -> Message? {
        if recording { return .recording(elapsed: elapsed) }
        if let reste = timerRemaining { return .timer(remaining: reste) }
        if thermal { return .thermal }
        if hint { return .hint }
        return nil
    }

    /// Ce que la capsule montre : le message s'il lui revient, sinon rien.
    static func capsule(recording: Bool, elapsed: TimeInterval, timerRemaining: Int?,
                        thermal: Bool, hint: Bool) -> Message? {
        message(recording: recording, elapsed: elapsed, timerRemaining: timerRemaining,
                thermal: thermal, hint: hint).flatMap { $0.showsInCapsule ? $0 : nil }
    }
}

/// **La capsule d'état, sous la rangée haute** (OPUS-19) : l'alerte thermique ou
/// la phrase du geste, une à la fois, avec leurs textes d'avant mot pour mot. Elle
/// ne prend aucun doigt : la scène sous elle vise et photographie. L'annonce
/// VoiceOver thermique reste portée par l'aperçu, qu'une prise la cache ou non.
struct ComposerCaptureStatusCapsule: View {
    @ObservedObject var session: ComposerCaptureSession
    @ObservedObject var timer: ComposerCaptureSelfTimer
    /// On écrit sur l'aperçu (#18638) : la phrase du geste cède au clavier.
    let typing: Bool

    /// La phrase du geste a servi : une prise a été faite (#16482).
    @AppStorage(ComposerShutterFeedback.hintSeenKey) private var hintSeen = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var recording: Bool { session.stage == .recording }

    /// Sous un cadre, dont le bas porte sa propre écriture (#9557), bande ouverte,
    /// dont les noms des cases prennent sa place (#18639), en prise et en retouche,
    /// la phrase se tait.
    private var showsHint: Bool {
        !typing && ComposerShutterFeedback.showsHint(
            base: !recording && !session.phase.isEditing && session.look.frame == ComposerPhotoFrame.none
                && session.openFamily == nil,
            hasTakenAPhoto: hintSeen)
    }

    private var showsLock: Bool {
        let capture = session.barCapture
        return ComposerCaptureHold.showsLock(stage: session.stage, holding: capture.holding, locked: capture.locked)
    }

    private var message: ComposerCaptureStatusLine.Message? {
        let chrono = ComposerCaptureTopRow.showsChrono(ComposerCaptureTopRow.Input(
            stage: session.stage, editing: session.phase.isEditing, pendingSegments: session.segments.count))
        return ComposerCaptureStatusLine.capsule(
            recording: chrono,
            elapsed: ComposerCaptureSegments.elapsed(segments: session.segments,
                                                     live: session.camera.recordingDuration, recording: recording),
            timerRemaining: timer.remaining,
            thermal: !session.phase.isEditing
                && ComposerCaptureSurfaceRule.showsThermalNotice(look: session.look, budget: session.thermalBudget),
            hint: showsHint)
    }

    var body: some View {
        ZStack {
            switch message {
            case .thermal:
                line(ComposerCaptureCopy.thermalNotice)
            case .hint:
                line(showsLock ? ComposerSceneCameraCopy.lockHint
                               : ComposerSceneCameraCopy.hint(mode: session.mode ?? .photo, stage: session.stage))
                    // VoiceOver a ses actions nommées : la phrase du geste ne se lit pas.
                    .accessibilityHidden(true)
            case .recording, .timer, nil:
                EmptyView()
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, MeeshySpacing.xl)
        .padding(.top, MeeshySpacing.sm)
        .allowsHitTesting(false)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: message)
        .adaptiveOnChange(of: session.camera.shutterPresses) { _, _ in hintSeen = true }
        .adaptiveOnChange(of: recording) { _, enregistre in if enregistre { hintSeen = true } }
    }

    private func line(_ texte: String) -> some View {
        Text(texte)
            .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
            .foregroundStyle(.white)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, MeeshySpacing.md)
            .padding(.vertical, MeeshySpacing.sm)
            .adaptiveLiquidGlass(in: Capsule())
            .transition(.opacity)
    }
}
