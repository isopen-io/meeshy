import Foundation

/// Les plafonds d'un enregistrement fait DANS l'application (#21184), miroir de
/// `packages/shared/types/capture-limits.ts`. Seuls le vocal du fil (et la
/// messagerie d'un appel manqué) et la vidéo filmée par la caméra du fil sont
/// plafonnés ; un fichier choisi, collé ou transféré n'a pas de durée maximale.
public enum CaptureLimits {
    public static let voiceRecordingMax: TimeInterval = 75
    public static let capturedVideoMax: TimeInterval = 300
    public static let countdownWindow: TimeInterval = 10
}

/// Où en est une prise face à son plafond : libre, dans ses dix dernières
/// secondes (le temps restant se montre, la jauge passe à l'orange), ou au
/// plafond (la prise s'arrête d'elle-même et reste prête à envoyer).
public enum CaptureCountdown: Equatable, Sendable {
    case free
    case closing(remaining: Int)
    case reached

    public static func of(elapsed: TimeInterval, limit: TimeInterval?) -> CaptureCountdown {
        guard let limit, limit > 0, elapsed.isFinite else { return .free }
        guard elapsed < limit else { return .reached }
        guard elapsed >= limit - CaptureLimits.countdownWindow else { return .free }
        return .closing(remaining: Int((limit - elapsed).rounded(.up)))
    }

    public var remainingSeconds: Int? {
        switch self {
        case .free: return nil
        case .closing(let remaining): return remaining
        case .reached: return 0
        }
    }

    public var isClosing: Bool { self != .free }

    /// La part du plafond déjà prise, bornée à `0...1` ; sans plafond, zéro.
    public static func fraction(elapsed: TimeInterval, limit: TimeInterval?) -> Double {
        guard let limit, limit > 0, elapsed.isFinite else { return 0 }
        return min(1, max(0, elapsed / limit))
    }
}
