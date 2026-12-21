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

/// **Le micro maintenu** (#21961, #24624) : maintenir enregistre, relâcher
/// envoie, glisser jusqu'au bord DROIT de la rangée annule, glisser vers le
/// haut verrouille. Machine pure, pilotée par les translations du doigt ;
/// chaque transition rend au plus un effet, que la barre relaie à l'hôte.
///
/// Le seuil d'annulation n'est pas une distance fixe : il se lit entre le
/// point de départ du doigt et le bord droit de la rangée, moins une marge
/// (`edgeInset`) — « tout à droite » vaut sur chaque largeur d'écran. Un
/// plancher (`minimumCancelDistance`) garde un vrai glissé quand le doigt part
/// déjà près du bord.
///
/// Relâcher se juge sur la durée que le micro a VRAIMENT enregistrée, jamais
/// sur le temps du doigt : sur un iPhone, `record()` met jusqu'à 1,5 s à
/// démarrer (#18489), et l'hôte jette en silence une prise plus courte que le
/// minimum. En deçà, relâcher n'envoie rien : la prise reste ouverte, mains
/// libres, comme pour un toucher ou le lecteur d'écran.
nonisolated struct RecordingGestureTrack: Equatable, Sendable {
    /// À cette distance du bord droit de la rangée, le doigt annule.
    static let edgeInset: CGFloat = 24
    /// Le glissé le plus court qui annule, quel que soit le départ.
    static let minimumCancelDistance: CGFloat = 80
    static let lockDistance: CGFloat = 70
    /// La durée minimale d'un vocal : en deçà, relâcher garde la prise.
    static let minimumHold: TimeInterval = 0.5

    private(set) var phase: RecordingGesturePhase = .idle
    private(set) var translation: CGSize = .zero
    private(set) var isFingerDown = false
    /// Où le doigt s'est posé, et l'étendue horizontale de la rangée, dans le
    /// même espace (global) que ses translations.
    private(set) var startX: CGFloat = 0
    private(set) var rowSpan: ClosedRange<CGFloat> = 0...0

    /// Le glissé vers la droite qui annule, depuis le départ jusqu'au bord.
    static func cancelDistance(from startX: CGFloat, toEdge trailingEdge: CGFloat) -> CGFloat {
        max(trailingEdge - edgeInset - startX, minimumCancelDistance)
    }

    var cancelDistance: CGFloat { Self.cancelDistance(from: startX, toEdge: rowSpan.upperBound) }

    /// Là où est le doigt maintenant, dans l'espace de la rangée.
    var fingerX: CGFloat { startX + translation.width }

    /// La part du chemin vers l'annulation déjà parcourue, de 0 à 1 : l'indice
    /// du bord droit s'allume à mesure que le doigt s'en approche.
    var cancelProgress: CGFloat {
        guard phase == .holding else { return 0 }
        return min(max(translation.width / cancelDistance, 0), 1)
    }

    /// La part du chemin vers le verrou déjà parcourue, de 0 à 1 : le
    /// cadenas se montre à mesure que le doigt monte.
    var lockProgress: CGFloat {
        guard phase == .holding else { return 0 }
        return min(max(-translation.height / Self.lockDistance, 0), 1)
    }

    mutating func press(at startX: CGFloat, rowSpan: ClosedRange<CGFloat>) -> RecordingGestureEffect? {
        self = RecordingGestureTrack(phase: .holding, translation: .zero, isFingerDown: true,
                                     startX: startX, rowSpan: rowSpan)
        return .start
    }

    mutating func drag(_ translation: CGSize) -> RecordingGestureEffect? {
        guard phase == .holding else { return nil }
        self.translation = translation
        if translation.width >= cancelDistance {
            phase = .cancelled
            return .cancel
        }
        if translation.height <= -Self.lockDistance {
            phase = .locked
            return .lock
        }
        return nil
    }

    mutating func release(recorded duration: TimeInterval) -> RecordingGestureEffect? {
        isFingerDown = false
        translation = .zero
        switch phase {
        case .holding:
            phase = duration >= Self.minimumHold ? .sent : .locked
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
