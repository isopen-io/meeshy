import AVFoundation
import SwiftUI
import UIKit
import MeeshySDK

// MARK: - La loi du geste

/// **Tenir puis glisser règle la lecture** (#25948). Une loi pure : à droite on
/// accélère, à gauche on ralentit, en haut on monte le volume, en bas on le
/// baisse. Le premier sens franchi garde le geste jusqu'au lever du doigt :
/// régler la vitesse ne touche jamais le volume, et l'inverse.
public nonisolated enum PlaybackAdjustLaw {
    public enum Axis: Sendable, Equatable { case speed, volume }

    /// Plus court que l'appui long d'une pièce (0,3 s) et d'une rangée (0,35 s) :
    /// le bouton tient la pression avant ce qui est derrière lui.
    public static let holdDuration: TimeInterval = 0.25
    /// Ce que le doigt parcourt avant que le geste choisisse son sens.
    public static let axisThreshold: CGFloat = 8

    public static let speedStep: Double = 0.1
    public static let pointsPerSpeedStep: CGFloat = 14
    /// Les bornes d'`AVAudioPlayer.rate` : au-delà, le réglage mentirait.
    public static let speedBounds: ClosedRange<Double> = 0.5...2.0

    public static let volumeStep: Double = 0.05
    public static let pointsPerVolumeStep: CGFloat = 7

    public static func axis(for travel: CGSize, offersVolume: Bool) -> Axis? {
        let horizontal = abs(travel.width)
        let vertical = abs(travel.height)
        guard offersVolume else { return horizontal >= axisThreshold ? .speed : nil }
        guard max(horizontal, vertical) >= axisThreshold else { return nil }
        return horizontal >= vertical ? .speed : .volume
    }

    /// La vitesse atteinte depuis celle du DÉBUT du geste.
    public static func speed(from start: PlaybackSpeed, travel: CGFloat) -> PlaybackSpeed {
        let steps = stepCount(travel: travel, pointsPerStep: pointsPerSpeedStep)
        guard steps != 0 else { return start }
        return PlaybackSpeed(rawValue: bounded(start.rawValue + steps * speedStep, to: speedBounds))
    }

    /// Le volume atteint, 0…1 ; monter le doigt (travel négatif) monte le son.
    public static func volume(from start: Double, travel: CGFloat) -> Double {
        let steps = stepCount(travel: -travel, pointsPerStep: pointsPerVolumeStep)
        guard steps != 0 else { return start }
        return bounded(start + steps * volumeStep, to: 0...1)
    }

    private static func stepCount(travel: CGFloat, pointsPerStep: CGFloat) -> Double {
        guard travel.isFinite else { return 0 }
        let beyond = max(0, abs(travel) - axisThreshold)
        let count = Double((beyond / pointsPerStep).rounded(.down))
        return travel < 0 ? -count : count
    }

    private static func bounded(_ value: Double, to bounds: ClosedRange<Double>) -> Double {
        let rounded = (value * 100).rounded() / 100
        return min(max(rounded, bounds.lowerBound), bounds.upperBound)
    }
}

// MARK: - Ce que l'hôte offre de régler

/// Les réglages qu'un bouton expose au geste. Paramètre OPAQUE : le bouton ne
/// sait pas quel moteur il règle. Sans `onVolume`, seule la vitesse se règle.
public struct PlaybackAdjustment {
    let speed: PlaybackSpeed
    let volume: Double
    let onSpeed: (PlaybackSpeed) -> Void
    let onVolume: ((Double) -> Void)?

    public init(speed: PlaybackSpeed, volume: Double = 1,
                onSpeed: @escaping (PlaybackSpeed) -> Void, onVolume: ((Double) -> Void)? = nil) {
        self.speed = speed
        self.volume = volume
        self.onSpeed = onSpeed
        self.onVolume = onVolume
    }
}

extension AudioPlaybackManager {
    /// Vitesse et volume de ce moteur, pour le bouton qui le joue.
    public var playbackAdjustment: PlaybackAdjustment {
        PlaybackAdjustment(speed: speed, volume: volume,
                           onSpeed: { [weak self] in self?.setSpeed($0) },
                           onVolume: { [weak self] in self?.setVolume($0) })
    }

    /// Pour le bouton d'UN vocal : la vitesse toujours, le volume seulement
    /// quand ce vocal est celui que le moteur tient.
    func playbackAdjustment(for attachmentId: String,
                            onSpeed: @escaping (PlaybackSpeed) -> Void) -> PlaybackAdjustment {
        guard hasLoadedPlayer, self.attachmentId == attachmentId else {
            return PlaybackAdjustment(speed: speed, onSpeed: onSpeed)
        }
        return PlaybackAdjustment(speed: speed, volume: volume, onSpeed: onSpeed,
                                  onVolume: { [weak self] in self?.setVolume($0) })
    }
}

extension SharedAVPlayerManager {
    /// Vitesse et volume de la vidéo en cours, pour son bouton central.
    var playbackAdjustment: PlaybackAdjustment {
        PlaybackAdjustment(speed: playbackSpeed, volume: Double(player?.volume ?? 1),
                           onSpeed: { [weak self] in self?.setSpeed($0) },
                           onVolume: { [weak self] in self?.player?.volume = Float($0) })
    }
}

// MARK: - Le geste

extension View {
    /// Tenir puis glisser règle `adjustment` ; un toucher simple joue `onTap`.
    /// `nil` ⇒ la vue est rendue telle quelle.
    @ViewBuilder
    public func playbackHoldAdjust(_ adjustment: PlaybackAdjustment?, isDark: Bool = true,
                                   showsReadout: Bool = true, onTap: @escaping () -> Void) -> some View {
        if let adjustment {
            modifier(PlaybackHoldAdjust(adjustment: adjustment, isDark: isDark, showsReadout: showsReadout, onTap: onTap))
        } else {
            self
        }
    }
}

/// La nappe du geste par-dessus son bouton, et la valeur réglée au-dessus.
/// Pendant le geste, `MediaScrubbingPreferenceKey` prévient l'hôte, qui retire
/// ses propres gestes (réponse au glissement, menu du message).
struct PlaybackHoldAdjust: ViewModifier {
    let adjustment: PlaybackAdjustment
    let isDark: Bool
    let showsReadout: Bool
    let onTap: () -> Void

    private struct Session: Equatable {
        let speed: PlaybackSpeed
        let volume: Double
        var axis: PlaybackAdjustLaw.Axis?
        var readout: String?
    }

    @State private var session: Session?

    func body(content: Content) -> some View {
        content
            .accessibilityAdjustableAction(adjustSpeed)
            .overlay {
                PlaybackHoldSurface(onTap: onTap, onBegin: begin, onMove: move, onEnd: { session = nil })
                    .accessibilityHidden(true)
            }
            .overlay(alignment: .top) { readout }
            .preference(key: MediaScrubbingPreferenceKey.self, value: session != nil)
    }

    @ViewBuilder
    private var readout: some View {
        if showsReadout, let text = session?.readout {
            AudioOutlinedText(text: text, size: MeeshyFont.captionSize, isDark: isDark)
                .offset(y: -MeeshySpacing.lg)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
    }

    private func begin() {
        HapticFeedback.medium()
        session = Session(speed: adjustment.speed, volume: adjustment.volume)
    }

    private func move(_ travel: CGSize) {
        guard var current = session else { return }
        guard let axis = current.axis
            ?? PlaybackAdjustLaw.axis(for: travel, offersVolume: adjustment.onVolume != nil) else { return }
        current.axis = axis
        let apply: () -> Void
        switch axis {
        case .speed:
            let speed = PlaybackAdjustLaw.speed(from: current.speed, travel: travel.width)
            apply = { adjustment.onSpeed(speed) }
            current.readout = speed.label
        case .volume:
            let volume = PlaybackAdjustLaw.volume(from: current.volume, travel: travel.height)
            apply = { adjustment.onVolume?(volume) }
            current.readout = AudioWaveformChipLaw.percentText(AudioWaveformChipLaw.percentage(volume))
        }
        guard current != session else { return }
        apply()
        if session?.readout != nil { HapticFeedback.light() }
        session = current
    }

    /// L'équivalent VoiceOver : un balayage vertical, un pas de vitesse.
    private func adjustSpeed(_ direction: AccessibilityAdjustmentDirection) {
        let step = PlaybackAdjustLaw.axisThreshold + PlaybackAdjustLaw.pointsPerSpeedStep
        switch direction {
        case .increment: adjustment.onSpeed(PlaybackAdjustLaw.speed(from: adjustment.speed, travel: step))
        case .decrement: adjustment.onSpeed(PlaybackAdjustLaw.speed(from: adjustment.speed, travel: -step))
        @unknown default: break
        }
    }
}

/// **L'appui long est pris par UIKit, pas par un `LongPressGesture`** : derrière
/// le bouton vivent des gestes SwiftUI simultanés ET le menu contextuel natif
/// (iOS 26), qu'une priorité SwiftUI n'arrête pas. Un reconnaisseur posé ici
/// les fait ATTENDRE son échec, et le défilement reste libre tant que le doigt
/// n'a pas tenu.
private struct PlaybackHoldSurface: UIViewRepresentable {
    let onTap: () -> Void
    let onBegin: () -> Void
    let onMove: (CGSize) -> Void
    let onEnd: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(surface: self) }

    func makeUIView(context: Context) -> UIView {
        let view = UIView()
        view.backgroundColor = .clear
        let tap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.tapped))
        let hold = UILongPressGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.held(_:)))
        hold.minimumPressDuration = PlaybackAdjustLaw.holdDuration
        for recognizer in [tap, hold] {
            recognizer.delegate = context.coordinator
            view.addGestureRecognizer(recognizer)
        }
        return view
    }

    func updateUIView(_ uiView: UIView, context: Context) {
        context.coordinator.surface = self
    }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        var surface: PlaybackHoldSurface
        private var origin: CGPoint = .zero

        init(surface: PlaybackHoldSurface) { self.surface = surface }

        nonisolated deinit {}

        @objc func tapped() { surface.onTap() }

        /// Mesuré dans la FENÊTRE : la liste des messages est retournée, le
        /// repère local y inverserait haut et bas.
        @objc func held(_ recognizer: UILongPressGestureRecognizer) {
            let location = recognizer.location(in: nil)
            switch recognizer.state {
            case .began:
                origin = location
                surface.onBegin()
            case .changed:
                surface.onMove(CGSize(width: location.x - origin.x, height: location.y - origin.y))
            case .ended, .cancelled, .failed:
                surface.onEnd()
            default:
                break
            }
        }

        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                               shouldBeRequiredToFailBy otherGestureRecognizer: UIGestureRecognizer) -> Bool {
            otherGestureRecognizer.view !== gestureRecognizer.view
                && !(otherGestureRecognizer is UIPanGestureRecognizer)
        }
    }
}
