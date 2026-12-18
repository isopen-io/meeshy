import CoreGraphics
import Foundation
import MeeshyUI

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
    static func isShowing(displayMode: CallDisplayMode, callState: CallState, isSystemPiPActive: Bool, isHandingOff: Bool = false) -> Bool {
        guard callState.isActive, !isSystemPiPActive else { return false }
        switch displayMode {
        case .banner: return true
        case .fullScreen: return isHandingOff
        default: return false
        }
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

    /// Vers le haut la carte suit le doigt jusqu'à une butée élastique. #24303 — vers le bas elle
    /// ne se déplace plus : elle s'étire (`CallInAppBannerStretch`).
    static func dragOffset(translation: CGFloat) -> CGFloat {
        guard translation < 0 else { return 0 }
        return -CallElastic.rubberBand(-translation, dimension: 140, coefficient: 1.2)
    }
}

/// **#24303 — la poignée tirée vers le bas ÉTIRE la bannière vers le plein écran.** Son bas suit le
/// doigt puis résiste, sans jamais dépasser la place qui reste sous elle (`room`) ; en grandissant
/// elle prend la forme de l'écran : son rayon se redresse et ses marges s'effacent. Au lâcher qui
/// décroche, l'écran d'appel part de ce cadre-là.
enum CallInAppBannerStretch {
    static func stretch(translation: CGFloat, room: CGFloat) -> CGFloat {
        guard translation > 0 else { return 0 }
        return CallElastic.rubberBand(translation, dimension: room, coefficient: 1)
    }

    static func progress(stretch: CGFloat, room: CGFloat) -> CGFloat {
        guard room > 0 else { return 0 }
        return min(max(stretch / room, 0), 1)
    }

    static func cornerRadius(progress: CGFloat) -> CGFloat {
        CallInAppBannerMetrics.cornerRadius * marginScale(progress: progress)
    }

    /// La part des marges de la carte qui reste : 1 au repos, 0 à la forme de l'écran.
    static func marginScale(progress: CGFloat) -> CGFloat {
        1 - min(max(progress, 0), 1)
    }

    static func room(windowHeight: CGFloat, cardBottom: CGFloat) -> CGFloat {
        max(windowHeight - cardBottom, 0)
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

// MARK: - #24396 Un appel entrant rangé reste un appel ENTRANT

/// Les boutons du bandeau d'un appel rangé, de gauche à droite.
enum CallStowedControl: Hashable, Sendable {
    /// Avant le décroché : entendre l'appelant, ou non (l'aperçu, `CallPreviewCoordinator`).
    case callerSound
    case answer
    case microphone
    case speaker
    case hangUp
}

/// **#24396 — pousser la bannière vers le haut ne refuse ni n'accepte : l'appel rangé SONNE ENCORE** (directive
/// porteur, #24396).
///
/// Tant qu'on n'a pas décroché, le bandeau dit « Appel entrant » (ou « Appel vidéo entrant »), décroche et règle le
/// son de l'appelant ; il ne raccroche pas, et le tirer ramène la BANNIÈRE, jamais la vignette. Décroché, il redevient
/// le bandeau d'un appel en cours.
enum CallStowedIncomingRule {
    static func isIncoming(_ callState: CallState) -> Bool {
        guard case .ringing(isOutgoing: false) = callState else { return false }
        return true
    }

    static func controls(callState: CallState) -> [CallStowedControl] {
        isIncoming(callState) ? [.callerSound, .answer] : [.microphone, .speaker, .hangUp]
    }

    /// Ce que dit le bandeau sous le nom : l'appel entrant et sa nature ; `nil` une fois décroché.
    static func title(callState: CallState, isVideo: Bool) -> String? {
        guard isIncoming(callState) else { return nil }
        return CallInAppBannerCopy.status(phase: .incoming, isVideo: isVideo, duration: "")
    }

    /// Le bandeau tiré vers le bas : la bannière tant que ça sonne, la vignette ensuite.
    static func pullTarget(callState: CallState) -> CallDisplayMode {
        isIncoming(callState) ? .banner : .bubble
    }

    /// Un appel qui sonne ne se replie pas en vignette : elle le dirait décroché.
    static func mayCollapseToBubble(callState: CallState, isSharing: Bool) -> Bool {
        !isIncoming(callState) && CallReturnPoint.mayCollapseToBubble(isSharing: isSharing)
    }

    static func hint(callState: CallState) -> String {
        isIncoming(callState)
            ? String(localized: "call.pill.incoming.hint", defaultValue: "Touchez ou tirez vers le bas pour revoir l'appel entrant", bundle: .main)
            : String(localized: "call.pill.tapToReturn", defaultValue: "Touchez pour revenir à l'appel en plein écran", bundle: .main)
    }
}

/// **#24396 — le bandeau d'un appel qui sonne, tiré ou touché, REDEVIENT la bannière, en morphe et fondu.**
///
/// La carte paraît sur le cadre du bandeau (1) et se pose à sa place (0) au ressort `morph` du kit ; le bandeau
/// s'efface à mesure qu'on le tire, et la carte reprend à l'opacité où il l'a laissée.
enum CallBannerReturnMorph {
    static let motion: MeeshyMotionToken = .morph
    /// L'opacité du bandeau tiré jusqu'au seuil, et celle d'où la carte repart.
    static let handoffOpacity: Double = 0.5

    static func frame(card: CGRect, band: CGRect, progress: CGFloat) -> CGRect {
        CallDockMorph.frame(from: card, to: band, progress: progress)
    }

    /// L'échelle et le déplacement, ancrés au coin haut-gauche de la carte, qui la posent sur `frame`.
    static func transform(card: CGRect, band: CGRect, progress: CGFloat) -> (scale: CGSize, offset: CGSize) {
        guard card.width > 0, card.height > 0 else { return (CGSize(width: 1, height: 1), .zero) }
        let shown = frame(card: card, band: band, progress: progress)
        return (
            CGSize(width: shown.width / card.width, height: shown.height / card.height),
            CGSize(width: shown.minX - card.minX, height: shown.minY - card.minY)
        )
    }

    static func bandOpacity(pullProgress: CGFloat) -> Double {
        1 - (1 - handoffOpacity) * Double(min(max(pullProgress, 0), 1))
    }

    static func cardOpacity(progress: CGFloat) -> Double {
        bandOpacity(pullProgress: progress)
    }

    static func accepts(_ arrival: CallBannerArrival?, currentCallId: String?) -> CallBannerArrival? {
        CallBannerAnswerMorph.accepts(arrival, currentCallId: currentCallId)
    }

    static func seconds(reduce: Bool) -> TimeInterval {
        Double(MeeshyMotionRecipe.resolve(token: motion, reduce: reduce).effectiveDurationMilliseconds) / 1000
    }
}
