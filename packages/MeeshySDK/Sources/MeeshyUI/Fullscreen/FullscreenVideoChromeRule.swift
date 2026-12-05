import CoreGraphics
import Foundation

/// Ce qui tient le centre d'un lecteur vidéo plein écran.
public nonisolated enum FullscreenVideoCenter: Equatable, Sendable {
    /// La piste est montée : lecture/pause et sauts.
    case transport
    /// La piste a été rendue (fin de flux, moteur repris) : un appui la relance.
    case replay
    /// Rien : le lecteur charge encore, ou l'échec a son propre écran.
    case empty
}

/// Ce qu'un glissement vertical conclut à son relâchement.
public nonisolated enum FullscreenVideoDragOutcome: Equatable, Sendable {
    case dismisses
    case cancels
}

/// **Les règles de chrome du lecteur vidéo plein écran** — présence, délai,
/// seuil. La vue les consomme ; aucune ne lit un lecteur.
public nonisolated enum FullscreenVideoChromeRule {

    /// Le chrome ne s'efface de lui-même que pendant une lecture, jamais sous
    /// le doigt qui parcourt la piste, jamais sous VoiceOver — qui n'aurait
    /// plus de sortie dans l'arbre.
    public static func autoHideDelay(chromeVisible: Bool,
                                     isPlaying: Bool,
                                     isScrubbing: Bool,
                                     voiceOverRunning: Bool) -> Double? {
        guard chromeVisible, !isScrubbing, !voiceOverRunning else { return nil }
        return FullscreenChromeState.initial.autoHideDelay(isPlaying: isPlaying)
    }

    /// Sous VoiceOver le chrome reste : la croix et la barre ne quittent pas
    /// l'arbre d'accessibilité.
    public static func showsChrome(requested: Bool, voiceOverRunning: Bool) -> Bool {
        requested || voiceOverRunning
    }

    /// Une piste rendue après un premier chargement réussi se relance d'un
    /// appui — jamais d'elle-même. Un lecteur qui se ferme vient de rendre la
    /// sienne : il n'offre rien à rejouer pendant qu'il glisse hors de l'écran.
    public static func center(playerMounted: Bool,
                              didInitialLoad: Bool,
                              loadFailed: Bool,
                              isClosing: Bool) -> FullscreenVideoCenter {
        if playerMounted { return .transport }
        return didInitialLoad && !loadFailed && !isClosing ? .replay : .empty
    }

    /// Le cadre suit le doigt vers le bas, et lui seul.
    public static func dragOffset(translationHeight: CGFloat) -> CGFloat {
        max(0, translationHeight)
    }

    public static func dragOutcome(translationHeight: CGFloat) -> FullscreenVideoDragOutcome {
        translationHeight > FullscreenChromeMetrics.dismissDragThreshold ? .dismisses : .cancels
    }
}

/// **La barre de progression d'une vidéo, dite et pilotée sans le doigt.**
public nonisolated enum VideoSeekBarRule {

    /// Le pas d'un saut : boutons ±10 s, action ajustable, raccourcis clavier.
    public static let skipStep: Double = 10

    public static func fraction(locationX: CGFloat, width: CGFloat) -> Double {
        guard width > 0 else { return 0 }
        return Double(min(max(locationX / width, 0), 1))
    }

    public static func percent(progress: Double) -> Int {
        guard progress.isFinite else { return 0 }
        return Int((min(max(progress, 0), 1) * 100).rounded())
    }

    /// Le déplacement d'un cran d'accessibilité, en secondes signées.
    public static func adjustment(increments: Bool) -> Double {
        increments ? skipStep : -skipStep
    }
}

/// Les combinaisons clavier du transport vidéo, les mêmes dans les deux plein
/// écrans. Les flèches nues restent à la pagination de la galerie.
public nonisolated enum VideoTransportShortcuts {
    public static let playPause: MeeshyKeyCombo = [.space]
    public static let seekBackward: MeeshyKeyCombo = [.shift, .left]
    public static let seekForward: MeeshyKeyCombo = [.shift, .right]
}
