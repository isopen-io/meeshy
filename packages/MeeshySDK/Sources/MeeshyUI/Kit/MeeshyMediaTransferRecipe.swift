import Foundation

/// Où en est un média sur l'appareil.
public nonisolated enum MeeshyMediaTransferState: Sendable, Equatable {
    /// Sur le serveur, pas encore sur l'appareil.
    case remote
    /// En cours ; `nil` quand l'avancement n'est pas connu.
    case downloading(progress: Double?)
    /// Sur l'appareil.
    case ready
    /// Le téléchargement a échoué.
    case failed
}

/// Le SEUL visage monté sur le bouton du média.
public nonisolated enum MeeshyMediaTransferFace: Sendable, Equatable {
    case download(caption: String?)
    case progress(fraction: Double?)
    case play(caption: String?, isPlaying: Bool)
    case retry(caption: String?)
}

/// Le geste que le visage déclenche.
public nonisolated enum MeeshyMediaTransferAction: Sendable, Equatable {
    case download
    case cancel
    case play
    case retry
}

/// **Règle 9 (#25407)** : l'état d'un média — sa taille, son avancement, son
/// échec — se lit SUR son bouton de téléchargement ou de lecture, et un seul
/// visage est monté à la fois : à télécharger → progression → lecture, ou
/// réessayer. La légende (taille, durée) est composée et traduite par l'hôte.
public nonisolated enum MeeshyMediaTransferRule {

    public static let captionSeparator = " · "

    /// Le visage de `state`, ou `nil` quand rien n'est à monter : un média prêt
    /// qui ne se joue pas (une image) n'a plus de bouton.
    public static func face(for state: MeeshyMediaTransferState,
                            isPlayable: Bool,
                            isPlaying: Bool = false,
                            caption: String?) -> MeeshyMediaTransferFace? {
        let shown = caption.flatMap { $0.isEmpty ? nil : $0 }
        switch state {
        case .remote: return .download(caption: shown)
        case .downloading(let progress): return .progress(fraction: progress.map { min(max($0, 0), 1) })
        case .ready: return isPlayable ? .play(caption: shown, isPlaying: isPlaying) : nil
        case .failed: return .retry(caption: shown)
        }
    }

    public static func action(for face: MeeshyMediaTransferFace) -> MeeshyMediaTransferAction {
        switch face {
        case .download: return .download
        case .progress: return .cancel
        case .play: return .play
        case .retry: return .retry
        }
    }

    /// Les parties non vides d'une légende, jointes par un point médian.
    public static func caption(_ parts: [String?]) -> String? {
        let kept = parts.compactMap { $0 }.filter { !$0.isEmpty }
        return kept.isEmpty ? nil : kept.joined(separator: captionSeparator)
    }

    /// Le glyphe du visage ; `nil` pour l'anneau, qui se dessine lui-même.
    public static func systemImage(for face: MeeshyMediaTransferFace) -> String? {
        switch face {
        case .download: return "arrow.down"
        case .progress: return nil
        case .play(_, let isPlaying): return isPlaying ? "pause.fill" : "play.fill"
        case .retry: return "arrow.clockwise"
        }
    }

    /// La légende du visage, s'il en porte une.
    public static func caption(of face: MeeshyMediaTransferFace) -> String? {
        switch face {
        case .download(let caption), .retry(let caption), .play(let caption, _): return caption
        case .progress: return nil
        }
    }
}
