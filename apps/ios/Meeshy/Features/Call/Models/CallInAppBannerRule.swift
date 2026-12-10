import CoreGraphics
import Foundation

/// **Au premier plan, un appel paraît dans une grande bannière, pas en plein écran** (#23183,
/// demande du porteur).
///
/// La bannière porte l'aperçu de l'appelant et les contrôles de l'appel ; l'écran d'en dessous
/// reste utilisable. La glisser vers le bas la range dans le bandeau d'appel réduit SANS raccrocher
/// ni refuser. En arrière-plan, CallKit garde la main : au retour, le plein écran comme avant.
enum CallInAppBannerRule {
    /// La forme que prend un appel ENTRANT qui commence à sonner.
    static func incomingRingingMode(appIsActive: Bool) -> CallDisplayMode {
        appIsActive ? .banner : .fullScreen
    }

    /// Ce que la bannière propose : avant le décroché ou une fois l'appel lancé.
    static func phase(of state: CallState) -> CallInAppBannerPhase? {
        switch state {
        case .ringing(isOutgoing: false): return .incoming
        case .idle, .ended: return nil
        default: return .live
        }
    }

    /// Les contrôles, de gauche à droite. La caméra et le filtre d'un appel entrant n'existent
    /// qu'en vidéo ; une fois l'appel lancé, la caméra se propose toujours (passer en vidéo), le
    /// filtre seulement quand l'appel porte de la vidéo.
    static func controls(phase: CallInAppBannerPhase, isVideo: Bool) -> [CallInAppBannerControl] {
        let look: [CallInAppBannerControl] = isVideo ? [.filter] : []
        switch phase {
        case .incoming:
            return [.microphone] + (isVideo ? [.camera] : []) + look + [.message, .decline, .answer]
        case .live:
            return [.microphone, .camera] + look + [.fullScreen, .hangUp]
        }
    }

    /// La bannière se montre pour un appel vivant en mode bannière ; le PiP système, qui est
    /// lui-même le point de retour, la tait.
    static func isShowing(displayMode: CallDisplayMode, callState: CallState, isSystemPiPActive: Bool) -> Bool {
        guard callState.isActive, !isSystemPiPActive, case .banner = displayMode else { return false }
        return true
    }

    /// Toucher l'appel réduit : tant qu'un appel entrant sonne, la bannière revient (on décroche
    /// là où on l'a laissé) ; sinon, le plein écran.
    static func expansionTarget(callState: CallState) -> CallDisplayMode {
        guard case .ringing(isOutgoing: false) = callState else { return .fullScreen }
        return .banner
    }

    /// Rangée, la bannière devient le bandeau d'appel réduit.
    static let stowedMode: CallDisplayMode = .pip

    /// La course du glissé qui range : la moitié suffit, un lancer franc aussi.
    static let stowCourse: CGFloat = 120
    static let stowCommitFraction: CGFloat = 0.5
    static let upwardDamping: CGFloat = 0.25

    static func dragOutcome(translation: CGFloat, predictedTranslation: CGFloat) -> CallInAppBannerDrag {
        guard translation > 0 || predictedTranslation > 0 else { return .settle }
        let committed = translation >= stowCourse * stowCommitFraction || predictedTranslation >= stowCourse
        return committed ? .stow : .settle
    }

    /// Le glissé est progressif : la bannière suit le doigt vers le bas, résiste vers le haut.
    static func dragOffset(translation: CGFloat) -> CGFloat {
        translation >= 0 ? translation : translation * upwardDamping
    }
}

enum CallInAppBannerPhase: Equatable, Sendable {
    case incoming
    case live
}

enum CallInAppBannerControl: Hashable, CaseIterable, Sendable {
    case microphone
    case camera
    case filter
    case message
    case decline
    case answer
    case fullScreen
    case hangUp
}

enum CallInAppBannerDrag: Equatable, Sendable {
    case stow
    case settle
}

enum CallInAppBannerMetrics {
    static let tapTarget: CGFloat = 44
    static let glyphDiameter: CGFloat = 44
    static let primaryDiameter: CGFloat = 52
    static let previewSize = CGSize(width: 76, height: 104)
    static let cornerRadius: CGFloat = 28
}

/// « Réduire les animations » : la bannière paraît et part en fondu, sans glisser.
enum CallInAppBannerMotion {
    static func slides(reduceMotion: Bool) -> Bool {
        !reduceMotion
    }
}
