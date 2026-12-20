import SwiftUI
import MeeshyUI
import MeeshySDK

/// **Le vocal vit dans la bande, et la ligne reste vivante** (planche du porteur,
/// `docs/product/barre-de-saisie-une-ligne/README.md` § I, #24360).
///
/// Pendant une prise, la bande au-dessus du champ devient une onde en miroir
/// autour du compteur : un point rouge tant que le doigt tient le micro (I1),
/// un ■ qui arrête et joint l'audio quand la prise est mains libres (I2, I7).
/// La ligne ne disparaît plus : (+) reste (+), le ■ du spectre suffit (#24927),
/// le champ reste libre (I4), la photo vient de la photothèque (I5) et Envoyer
/// paraît à droite, clavier présent ou non, pour arrêter et tout emporter (I6, I8).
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

    /// Le miroir d'un seul tenant, d'un bord à l'autre : le compteur se pose PAR-DESSUS, il ne le coupe pas (#24717).
    static func spanning(_ levels: [Double]) -> [Double] {
        let wave = mirrored(levels)
        return wave.leading + wave.trailing
    }

    /// Sous la durée minimale, rien ne part et rien ne se joint (I11).
    static func outlasts(duration: TimeInterval) -> Bool {
        duration >= RecordingGestureTrack.minimumHold
    }

    /// Envoyer paraît pendant toute la prise, clavier présent ou non : il arrête et emporte l'audio, le texte et
    /// les pièces jointes (I6, I8, #24927).
    static func sendsWhileRecording(recording: Bool) -> Bool { recording }

    static func photoDoor(recording: Bool) -> PhotoDoor {
        recording ? .library : .camera
    }
}

/// La bande d'une prise vocale : le spectre d'un bord à l'autre, le compteur posé par-dessus au centre (#24717).
struct ComposerVoiceBand: View {
    let duration: TimeInterval
    let limit: TimeInterval?
    let levels: [CGFloat]?
    let textColor: Color
    let reduceMotion: Bool
    let onStop: () -> Void

    @Environment(\.composerRecordingHold) private var hold

    private var mark: ComposerVoiceBandLaw.Mark {
        ComposerVoiceBandLaw.mark(fingerDown: hold.isFingerDown, phase: hold.phase)
    }

    /// Pendant le maintien, la plaque couvre la bande et porte son propre spectre ; mains libres, la bande et son ■.
    var body: some View {
        ZStack {
            ComposerVoiceSpectrum(levels: levels, reduceMotion: reduceMotion)
            ComposerVoiceCounter(duration: duration, limit: limit, textColor: textColor) { markView }
        }
        .overlay(alignment: .bottom) { ComposerVoiceProgress(duration: duration, limit: limit, textColor: textColor) }
        .frame(height: ComposerVoiceBandLaw.height)
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.top, MeeshySpacing.xs)
        .meeshyMotion(.rise, value: mark)
        .transition(reduceMotion ? .opacity : .opacity.combined(with: .move(edge: .bottom)))
    }

    @ViewBuilder
    private var markView: some View {
        switch mark {
        case .dot:
            ComposerRecordingDot()
        case .stop:
            stopButton
        }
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

/// Le spectre d'une prise, d'un seul tenant : le plus récent au centre, sous le compteur, le plus ancien aux deux
/// bords ; peint du grave à l'aigu comme le talkie (#24717).
struct ComposerVoiceSpectrum: View {
    let levels: [CGFloat]?
    let reduceMotion: Bool

    var body: some View {
        let values = ComposerVoiceBandLaw.spanning(ComposerVoiceBandLaw.levels(levels?.map { Double($0) }, reduceMotion: reduceMotion))
        ComposerRecordingWaveShape(levels: ComposerWaveLevels(values))
            .fill(LinearGradient(gradient: VoiceSpectrumPalette.gradient, startPoint: .leading, endPoint: .trailing))
            .animation(reduceMotion ? nil : .spring(response: 0.08, dampingFraction: 0.6), value: values)
            .frame(maxWidth: .infinity)
            .accessibilityHidden(true)
    }
}

/// « ● 0:04 » posé PAR-DESSUS le spectre, sur une pastille de verre qui le garde lisible (#24717).
struct ComposerVoiceCounter<Mark: View>: View {
    let duration: TimeInterval
    let limit: TimeInterval?
    let textColor: Color
    @ViewBuilder let mark: () -> Mark

    var body: some View {
        HStack(spacing: MeeshySpacing.xs) {
            mark()
            ComposerRecordingTimer(duration: duration, limit: limit, isRecording: true, timerColor: textColor,
                                   showsDot: false, showsGauge: false)
        }
        .padding(.horizontal, MeeshySpacing.sm)
        .frame(minHeight: 28)
        .meeshyGlass(in: Capsule())
        .fixedSize()
    }
}

/// Le point rouge du maintien : relâcher envoie (I1). C'est LUI qui clignote — il n'y a pas un second point à côté.
struct ComposerRecordingDot: View {
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    @State private var dimmed = false

    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    var body: some View {
        Circle()
            .fill(MeeshyColors.error)
            .frame(width: 10, height: 10)
            .opacity(dimmed ? 0.3 : 1)
            .animation(MeeshyMotion.loopAnimation(.pulse, isRunning: true, reduce: reduceMotion), value: dimmed)
            .onAppear { dimmed = !reduceMotion }
            .accessibilityHidden(true)
    }
}

/// La jauge du plafond (#21184) : d'un bord à l'autre de la pastille, sous le spectre, orange sur les dix dernières secondes.
struct ComposerVoiceProgress: View {
    let duration: TimeInterval
    let limit: TimeInterval?
    let textColor: Color

    var body: some View {
        if limit != nil {
            let closing = CaptureCountdown.of(elapsed: duration, limit: limit).isClosing
            GeometryReader { proxy in
                Capsule(style: .continuous).fill(textColor.opacity(0.2))
                    .overlay(alignment: .leading) {
                        Capsule(style: .continuous)
                            .fill(closing ? MeeshyColors.warning : textColor)
                            .frame(width: proxy.size.width * CaptureCountdown.fraction(elapsed: duration, limit: limit))
                    }
            }
            .frame(height: 3)
            .accessibilityHidden(true)
        }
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
