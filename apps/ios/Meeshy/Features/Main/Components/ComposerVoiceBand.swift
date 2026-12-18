import SwiftUI
import MeeshyUI

/// **Le vocal vit dans la bande, et la ligne reste vivante** (planche du porteur,
/// `docs/product/barre-de-saisie-une-ligne/README.md` § I, #24360).
///
/// Pendant une prise, la bande au-dessus du champ devient une onde en miroir
/// autour du compteur : un point rouge tant que le doigt tient le micro (I1),
/// un ■ qui arrête et joint l'audio quand la prise est mains libres (I2, I7).
/// La ligne ne disparaît plus : (+) devient × et annule (I3), le champ reste
/// libre (I4), la photo vient de la photothèque (I5) et Envoyer emporte tout
/// ensemble dès qu'il y a du texte ou une image (I6, I8).
///
/// La loi décide, les vues lisent (J3).
nonisolated enum ComposerVoiceBandLaw {

    /// Ce que porte le compteur au centre.
    enum Mark: Equatable, Sendable {
        /// Le doigt tient le micro : relâcher envoie (I1).
        case dot
        /// Mains libres : toucher arrête et joint l'audio au message (I2, I7).
        case stop
    }

    /// Ce que fait la porte de la fin du champ pendant une prise.
    enum PhotoDoor: Equatable, Sendable {
        case camera
        /// La caméra prendrait le micro : la photo vient de la photothèque (I5).
        case library
    }

    /// La hauteur de la bande : celle d'une cible tactile, le ■ compris.
    static let height: CGFloat = 44

    /// L'onde qu'on voit sous « Réduire les animations », ou quand l'hôte ne relaie pas le micro (I11).
    static let stillProfile: [Double] = [0.22, 0.4, 0.62, 0.48, 0.8, 0.56, 0.7, 0.36, 0.5, 0.28]

    static func mark(fingerDown: Bool, phase: RecordingGesturePhase) -> Mark {
        fingerDown && phase == .holding ? .dot : .stop
    }

    /// Les niveaux lus par l'onde : vivants, ou le profil fixe (I11).
    static func levels(_ live: [Double]?, reduceMotion: Bool) -> [Double] {
        guard !reduceMotion, let live, !live.isEmpty else { return stillProfile }
        return live
    }

    /// L'onde en MIROIR : le plus récent touche le compteur des deux côtés, le plus ancien part vers les bords (I1).
    static func mirrored(_ levels: [Double]) -> (leading: [Double], trailing: [Double]) {
        (levels, levels.reversed())
    }

    /// Sous la durée minimale, rien ne part et rien ne se joint (I11).
    static func outlasts(duration: TimeInterval) -> Bool {
        duration >= RecordingGestureTrack.minimumHold
    }

    /// (+) devient × pendant la prise, et annule (I3).
    static func plusCancels(recording: Bool) -> Bool { recording }

    /// Envoyer paraît pendant la prise dès qu'il y a du texte ou une image (I6) — la prise seule ne suffit pas :
    /// relâcher le micro ou toucher ■ sont ses chemins.
    static func sendsWhileRecording(hasText: Bool, pieces: Int) -> Bool {
        hasText || pieces > 0
    }

    static func photoDoor(recording: Bool) -> PhotoDoor {
        recording ? .library : .camera
    }
}

/// La bande d'une prise vocale : l'onde à gauche, le compteur au centre, son miroir à droite.
struct ComposerVoiceBand: View {
    let duration: TimeInterval
    let limit: TimeInterval?
    let levels: [CGFloat]?
    let tint: Color
    let textColor: Color
    let reduceMotion: Bool
    let onStop: () -> Void

    @Environment(\.composerRecordingHold) private var hold

    private var mark: ComposerVoiceBandLaw.Mark {
        ComposerVoiceBandLaw.mark(fingerDown: hold.isFingerDown, phase: hold.phase)
    }

    private var wave: (leading: [Double], trailing: [Double]) {
        ComposerVoiceBandLaw.mirrored(ComposerVoiceBandLaw.levels(levels?.map { Double($0) }, reduceMotion: reduceMotion))
    }

    /// Tant que le doigt tient le micro, la capsule de la rangée porte l'onde et le compteur : la bande s'efface (#24624).
    private var yieldsToTheCapsule: Bool { ComposerHoldCapsuleLaw.morphs(hold) }

    var body: some View {
        Group {
            if !yieldsToTheCapsule { band }
        }
        .meeshyMotion(.morph, value: yieldsToTheCapsule)
    }

    private var band: some View {
        let wave = wave
        return HStack(spacing: MeeshySpacing.sm) {
            waveHalf(wave.leading)
            counter
            waveHalf(wave.trailing)
        }
        .frame(height: ComposerVoiceBandLaw.height)
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.top, MeeshySpacing.xs)
        .meeshyMotion(.rise, value: mark)
        .transition(reduceMotion ? .opacity : .opacity.combined(with: .move(edge: .bottom)))
    }

    private func waveHalf(_ values: [Double]) -> some View {
        ComposerRecordingWaveShape(levels: ComposerWaveLevels(values))
            .fill(tint.opacity(0.85))
            .animation(reduceMotion ? nil : .spring(response: 0.08, dampingFraction: 0.6), value: values)
            .frame(maxWidth: .infinity)
            .accessibilityHidden(true)
    }

    @ViewBuilder
    private var counter: some View {
        HStack(spacing: MeeshySpacing.xs) {
            switch mark {
            case .dot:
                Circle().fill(MeeshyColors.error).frame(width: 10, height: 10).accessibilityHidden(true)
            case .stop:
                stopButton
            }
            ComposerRecordingTimer(duration: duration, limit: limit, isRecording: true, timerColor: textColor)
        }
        .fixedSize()
    }

    private var stopButton: some View {
        Button {
            guard ComposerVoiceBandLaw.outlasts(duration: duration) else { return HapticFeedback.error() }
            onStop()
        } label: {
            ZStack {
                Circle().fill(MeeshyColors.error)
                RoundedRectangle(cornerRadius: 2, style: .continuous).fill(Color.white).frame(width: 10, height: 10)
            }
            .frame(width: 28, height: 28)
            .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(String(localized: "composer.recording.stop", defaultValue: "Arrêter et joindre le vocal", bundle: .main))
        .accessibilityHint(String(localized: "composer.recording.stopAndAttach.hint",
                                  defaultValue: "Place le message vocal dans les pièces jointes pour l'éditer avant l'envoi", bundle: .main))
    }
}

/// (+) devenu × pendant la prise : toucher annule (I3), l'appui long ajoute une image de la photothèque (I5).
struct ComposerRecordingCancelDoor: View {
    let onCancel: () -> Void
    let onLibrary: (() -> Void)?

    @State private var held = false

    var body: some View {
        Button {
            guard !held else { return held = false }
            onCancel()
        } label: {
            Image(systemName: "xmark")
                .font(.body.weight(.semibold))
                .foregroundStyle(MeeshyColors.error)
                .frame(width: ComposerBarMetrics.controlSide, height: ComposerBarMetrics.controlSide)
                .meeshyGlass(in: Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(String(localized: "composer.recording.cancel", defaultValue: "Annuler l'enregistrement", bundle: .main))
        .modifier(ComposerHoldGesture(name: String(localized: "composer.recording.addImage", defaultValue: "Ajouter une image", bundle: .main),
                                      onBegan: { held = false },
                                      onHold: onLibrary.map { open in { held = true; open() } }))
    }
}

/// L'onde tracée en UN chemin : chaque image de l'animation retrace toutes les
/// barres d'un seul remplissage, au lieu d'une vue animée par barre.
nonisolated struct ComposerRecordingWaveShape: Shape {
    var levels: ComposerWaveLevels

    var animatableData: ComposerWaveLevels {
        get { levels }
        set { levels = newValue }
    }

    func path(in rect: CGRect) -> Path {
        let width = ComposerRecordingWaveLaw.barWidth
        let step = width + ComposerRecordingWaveLaw.barSpacing
        let count = ComposerRecordingWaveLaw.barCount(width: rect.width)
        let originX = rect.midX - (CGFloat(count) * step - ComposerRecordingWaveLaw.barSpacing) / 2
        let corner = CGSize(width: width / 2, height: width / 2)
        var path = Path()
        for index in 0..<count {
            let level = ComposerRecordingWaveLaw.level(at: index, barCount: count, levels: levels.values)
            let height = ComposerRecordingWaveLaw.barHeight(level: level, maxHeight: rect.height)
            let bar = CGRect(x: originX + CGFloat(index) * step, y: rect.midY - height / 2, width: width, height: height)
            path.addRoundedRect(in: bar, cornerSize: corner)
        }
        return path
    }
}
