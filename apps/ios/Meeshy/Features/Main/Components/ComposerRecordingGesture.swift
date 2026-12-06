import Foundation
import CoreGraphics

/// Où en est le doigt sur le micro (#21961).
nonisolated enum RecordingGesturePhase: Equatable, Sendable {
    case idle
    case holding
    case locked
    case cancelled
    case sent
}

/// Ce que la barre doit faire quand la phase change : démarrer la prise,
/// l'annuler, la verrouiller (mains libres) ou l'envoyer.
nonisolated enum RecordingGestureEffect: Equatable, Sendable {
    case start
    case cancel
    case lock
    case send
}

/// **Le micro maintenu** (#21961) : maintenir enregistre, relâcher envoie,
/// glisser à gauche annule, glisser vers le haut verrouille. Machine pure,
/// pilotée par les translations du doigt ; chaque transition rend au plus un
/// effet, que la barre relaie à l'hôte.
///
/// Un toucher plus bref que la durée minimale d'un vocal n'envoie rien : il
/// laisse la prise ouverte, mains libres, comme le lecteur d'écran.
nonisolated struct RecordingGestureTrack: Equatable, Sendable {
    static let cancelDistance: CGFloat = 80
    static let lockDistance: CGFloat = 70
    /// La durée minimale d'un vocal : en deçà, relâcher est un toucher.
    static let minimumHold: TimeInterval = 0.5

    private(set) var phase: RecordingGesturePhase = .idle
    private(set) var translation: CGSize = .zero
    private(set) var isFingerDown = false
    private var pressedAt: Date?

    /// La part du chemin vers l'annulation déjà parcourue, de 0 à 1 : la ligne
    /// d'aide suit le doigt.
    var cancelProgress: CGFloat {
        guard phase == .holding else { return 0 }
        return min(max(-translation.width / Self.cancelDistance, 0), 1)
    }

    mutating func press(at date: Date) -> RecordingGestureEffect? {
        self = RecordingGestureTrack(phase: .holding, translation: .zero, isFingerDown: true, pressedAt: date)
        return .start
    }

    mutating func drag(_ translation: CGSize) -> RecordingGestureEffect? {
        guard phase == .holding else { return nil }
        self.translation = translation
        if translation.width <= -Self.cancelDistance {
            phase = .cancelled
            return .cancel
        }
        if translation.height <= -Self.lockDistance {
            phase = .locked
            return .lock
        }
        return nil
    }

    mutating func release(at date: Date) -> RecordingGestureEffect? {
        isFingerDown = false
        translation = .zero
        switch phase {
        case .holding:
            let heldFor = pressedAt.map { date.timeIntervalSince($0) } ?? 0
            phase = heldFor >= Self.minimumHold ? .sent : .locked
            return phase == .sent ? .send : .lock
        case .locked:
            return nil
        case .idle, .cancelled, .sent:
            phase = .idle
            return nil
        }
    }

    /// Le système a repris le geste (appel entrant, centre de contrôle) : la
    /// prise reste ouverte plutôt que de partir ou de se perdre.
    mutating func interrupt() -> RecordingGestureEffect? {
        guard isFingerDown else { return nil }
        isFingerDown = false
        translation = .zero
        guard phase == .holding else { return nil }
        phase = .locked
        return .lock
    }

    /// La prise est finie, quel que soit le chemin (plaque, hôte, plafond).
    /// Un doigt encore posé ne rejoue rien : son relâcher n'envoie pas, et il
    /// ne relance pas de prise.
    mutating func recordingEnded() {
        guard isFingerDown else {
            self = RecordingGestureTrack()
            return
        }
        phase = .idle
        translation = .zero
    }
}
