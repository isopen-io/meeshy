import CoreGraphics
import Foundation
import MeeshySDK

// MARK: - Call Display Mode

enum CallDisplayMode: Sendable {
    case fullScreen
    case pip
    case bubble
    /// #23183 — au premier plan, la grande bannière en haut de l'app : aperçu et contrôles,
    /// l'écran d'en dessous reste utilisable (`CallInAppBannerView`).
    case banner
}

/// Bord horizontal d'ancrage de la bulle d'appel repliée (`CallBubbleView`),
/// mis à jour au relâchement du drag de repositionnement.
enum BubbleHorizontalEdge: Sendable { case leading, trailing }
