import Foundation
import MeeshySDK

/// **Ce que le bouton d'un média monte à l'instant** (directive porteur du 2026-12-21, #21831, règle 9 de #21517).
/// Un seul contrôle à la fois, au même endroit : à télécharger (la taille s'écrit sous le bouton), l'anneau du
/// transfert, le contrôle de lecture, puis « réessayer » après un échec. Le contrôle qui ne sert plus est déchargé,
/// jamais caché par l'opacité. La taille et la progression d'un téléchargement ne s'écrivent nulle part ailleurs.
public nonisolated enum MediaPlayControlFace: Equatable, Sendable {
    case download
    /// Un téléchargement ; `fraction` est `nil` tant qu'il ne compte pas.
    case transfer(fraction: Double?)
    /// Le fichier est là, le moteur le prépare : un anneau sans valeur, sans taille.
    case loading
    case play(isPlaying: Bool)
    case retry

    /// Le contrôle monté, sans la valeur qui bouge : la bascule ne s'anime qu'entre deux contrôles.
    public enum Kind: Equatable, Sendable { case download, transfer, loading, play, retry }

    public static func of(availability: AudioAvailability, isLoading: Bool, isPlaying: Bool,
                          hasFailed: Bool) -> MediaPlayControlFace {
        if case .downloading = availability {
            return .transfer(fraction: AudioProgressRingRecipe.transferFraction(availability: availability))
        }
        if hasFailed { return .retry }
        switch availability {
        case .needsDownload: return .download
        case .ready where isLoading: return .loading
        case .ready, .downloading: return .play(isPlaying: isPlaying)
        }
    }

    public var kind: Kind {
        switch self {
        case .download: return .download
        case .transfer: return .transfer
        case .loading: return .loading
        case .play: return .play
        case .retry: return .retry
        }
    }

    /// La taille du fichier s'écrit sur le bouton tant que le fichier n'est pas là.
    public var showsSize: Bool { kind != .play && kind != .loading }
}
