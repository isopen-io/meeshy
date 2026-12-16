import CoreGraphics
import Foundation

/// **Au premier plan, un appel paraît dans une grande bannière, pas en plein écran** (#23183,
/// demande du porteur).
///
/// La bannière porte l'aperçu de l'appelant et les contrôles de l'appel ; l'écran d'en dessous
/// reste utilisable. #24156 — tirer sa poignée vers le bas DÉCROCHE et ouvre le plein écran ;
/// « Décrocher » décroche et réduit (audio ⇒ bandeau, vidéo ⇒ vignette) ; un jet vers le haut la
/// range dans le bandeau SANS raccrocher ni refuser. En arrière-plan, CallKit garde la main : au
/// retour, le plein écran comme avant.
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
    /// #24156 — avant le décroché, le filtre est offert à TOUT appel : la voix se règle aussi.
    static func controls(phase: CallInAppBannerPhase, isVideo: Bool) -> [CallInAppBannerControl] {
        switch phase {
        case .incoming:
            return [.microphone] + (isVideo ? [.camera] : []) + [.filter, .message, .decline, .answer]
        case .live:
            return [.microphone, .camera] + (isVideo ? [.filter] : []) + [.fullScreen, .hangUp]
        }
    }

    /// Le tiroir du filtre : la voix d'abord (l'isolation vocale du système, #11295), puis les
    /// looks de l'image quand l'appel est vidéo.
    static func filterTray(isVideo: Bool) -> [CallInAppBannerFilterEntry] {
        [.voiceIsolation] + (isVideo ? CallInAppBannerActions.filterChoices.map(CallInAppBannerFilterEntry.look) : [])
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

    /// Décroché depuis la bannière, l'appel se réduit : audio ⇒ bandeau, vidéo ⇒ vignette.
    static func answeredMode(isVideo: Bool) -> CallDisplayMode {
        CallReducedForm.reducedMode(isVideo: isVideo)
    }

    /// Ce que fait la poignée tirée jusqu'au bout : décrocher puis plein écran tant que ça
    /// sonne, sinon le plein écran.
    static func openStep(callState: CallState) -> CallInAppBannerOpenStep {
        guard case .ringing(isOutgoing: false) = callState else { return .fullScreen }
        return .answerFullScreen
    }

    /// La poignée vers le bas n'ouvre le plein écran que sur un tirage LONG ou un lancer FORT
    /// (retour porteur, #24156) : décrocher en grand se décide, il ne s'échappe pas.
    static let openLongPull: CGFloat = 200
    static let openFlickSurplus: CGFloat = 280
    /// Vers le haut, un petit jet range l'appel dans la barre du haut.
    static let stowCourse: CGFloat = 24
    static let stowPredicted: CGFloat = 80

    static func dragOutcome(translation: CGFloat, predictedTranslation: CGFloat) -> CallInAppBannerDrag {
        if translation >= openLongPull || predictedTranslation - translation >= openFlickSurplus { return .open }
        if translation <= -stowCourse || predictedTranslation <= -stowPredicted { return .stow }
        return .settle
    }

    /// Le glissé est progressif et élastique dans les deux sens : vers le bas la carte résiste
    /// franchement, vers le haut elle suit davantage le doigt jusqu'à une butée.
    static func dragOffset(translation: CGFloat) -> CGFloat {
        translation >= 0
            ? CallElastic.rubberBand(translation, dimension: 300, coefficient: 0.5)
            : -CallElastic.rubberBand(-translation, dimension: 140, coefficient: 1.2)
    }
}

enum CallInAppBannerOpenStep: Equatable, Sendable {
    case answerFullScreen
    case fullScreen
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

enum CallInAppBannerFilterEntry: Hashable {
    case voiceIsolation
    case look(VideoFilterPreset)
}

enum CallInAppBannerDrag: Equatable, Sendable {
    case open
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
