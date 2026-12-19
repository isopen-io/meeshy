import Foundation
import SwiftUI
import MeeshyUI

/// **Le vocabulaire du viseur** (#4080, vue `2b`).
///
/// Séparé de la vue pour la raison habituelle du dépôt : une chaîne composée
/// dans un corps de vue est hors de portée d'un témoin, et celles-ci portent
/// une RÈGLE — la phrase du bas change avec le mode ET l'étape, et c'est elle
/// qui dit à l'auteur quoi faire de son doigt.
@MainActor
enum ComposerSceneCameraCopy {

    static func label(for mode: ComposerSceneCameraMode) -> String {
        switch mode {
        case .photo:
            return String(localized: "composer.camera.mode.photo",
                          defaultValue: "Photo", bundle: .main)
        case .video:
            return String(localized: "composer.camera.mode.video",
                          defaultValue: "Vidéo", bundle: .main)
        case .handsFree:
            return String(localized: "composer.camera.mode.handsFree",
                          defaultValue: "Mains libres", bundle: .main)
        }
    }

    /// La phrase du bas. La CLÉ vient de `ComposerSceneCamera.hintKey` — la
    /// règle est là-bas, éprouvée sans monter de vue ; ici n'est que la table
    /// de traduction. Les deux ne peuvent pas diverger : un `switch` exhaustif
    /// sur les mêmes clés.
    static func hint(mode: ComposerSceneCameraMode,
                     stage: ComposerSceneCameraStage) -> String {
        switch ComposerSceneCamera.hintKey(mode: mode, stage: stage) {
        case "composer.camera.hint.photo":
            return String(localized: "composer.camera.hint.photo",
                          defaultValue: "toucher deux fois pour une photo · maintenir pour filmer",
                          bundle: .main)
        case "composer.camera.hint.video":
            return String(localized: "composer.camera.hint.video",
                          defaultValue: "maintenir pour filmer · relâcher pour poser dans la scène",
                          bundle: .main)
        case "composer.camera.hint.videoHolding":
            return String(localized: "composer.camera.hint.videoHolding",
                          defaultValue: "relâcher pour poser dans la scène",
                          bundle: .main)
        case "composer.camera.hint.handsFreeStart":
            return String(localized: "composer.camera.hint.handsFreeStart",
                          defaultValue: "toucher pour lancer — les mains libres",
                          bundle: .main)
        default:
            return String(localized: "composer.camera.hint.handsFreeStop",
                          defaultValue: "toucher pour arrêter et poser dans la scène",
                          bundle: .main)
        }
    }

    /// **Le compte des segments, au PLURIEL correct.** Une chaîne « %d
    /// SEGMENTS » figée dirait « 1 SEGMENTS » — et c'est la première chose
    /// qu'on voit après une prise unique, donc le cas le plus fréquent.
    static func segmentCount(_ n: Int) -> String {
        String(localized: "composer.camera.segments",
               defaultValue: "\(n) segments", bundle: .main)
    }

    static var dropSegmentLabel: String {
        String(localized: "composer.camera.dropSegment",
               defaultValue: "Retirer le dernier segment", bundle: .main)
    }

    /// « Poser », jamais « Valider » : le mot dit ce que le geste FAIT à la
    /// scène, et c'est la phrase de la planche — « ✓ pour poser dans la scène ».
    static var validateLabel: String {
        String(localized: "composer.camera.validate",
               defaultValue: "Poser dans la scène", bundle: .main)
    }

    /// **Une prise se perdrait** — un enregistrement, des segments qui attendent
    /// leur `✓`, ou la prise qu'on retouche (#9781). La question dit ce qui se
    /// perd ; les deux choix, ce qu'ils font.
    static func discardTitle(photo: Bool) -> String {
        photo
            ? String(localized: "composer.camera.discard.photo.title",
                     defaultValue: "Abandonner la photo ?", bundle: .main)
            : String(localized: "composer.camera.discard.title",
                     defaultValue: "Abandonner la vidéo ?", bundle: .main)
    }

    static var discardConfirm: String {
        String(localized: "composer.camera.discard.confirm",
               defaultValue: "Abandonner", bundle: .main)
    }

    static var discardKeep: String {
        String(localized: "composer.camera.discard.keep",
               defaultValue: "Continuer", bundle: .main)
    }

    /// **Le libellé dit OÙ l'on va**, jamais où l'on est : un lecteur d'écran
    /// n'a pas la carte sous les yeux pour deviner ce qu'un appui ferait.
    static func sizeLabel(_ size: ComposerSceneCameraSize) -> String {
        size == .card
            ? String(localized: "composer.camera.size.enterFullScreen",
                     defaultValue: "Passer en plein écran", bundle: .main)
            : String(localized: "composer.camera.size.exitFullScreen",
                     defaultValue: "Revenir à la carte", bundle: .main)
    }

    /// La grille des tiers du viseur, dans le menu `⋯` (CAM-2).
    static var gridLabel: String {
        String(localized: "composer.camera.grid", defaultValue: "Grille", bundle: .main)
    }

    /// Le retardateur, dans le menu `⋯` (CAM-4).
    static var selfTimerLabel: String {
        String(localized: "composer.camera.selfTimer", defaultValue: "Retardateur", bundle: .main)
    }

    static func selfTimerOption(_ delai: ComposerCaptureSelfTimerDelay, locale: Locale = .current) -> String {
        guard delai != .off else {
            return String(localized: "composer.camera.selfTimer.off", defaultValue: "Désactivé", bundle: .main)
        }
        return String(format: String(localized: "composer.camera.selfTimer.seconds", defaultValue: "%@ s", bundle: .main),
                      LocalizedNumber.exact(delai.rawValue, locale: locale))
    }

    /// Le bouton `⋯` du viseur, qui ouvre la grille et la taille (OPUS-6).
    static var moreLabel: String {
        String(localized: "composer.camera.more", defaultValue: "Plus d’options", bundle: .main)
    }

    /// La bascule d'objectif — l'action, parce qu'elle n'a que deux positions
    /// et qu'aucune des deux n'a besoin d'être nommée pour qu'on sache ce
    /// qu'un appui fera.
    static var flipLabel: String {
        String(localized: "composer.camera.flip",
               defaultValue: "Changer d'objectif", bundle: .main)
    }

    /// **La sortie du viseur.** « Annuler » serait faux — rien n'est annulé.
    /// Le mot dit ce qu'on RETROUVE, et c'est l'hôte qui le sait (#22114).
    static func disarmLabel(_ exit: ComposerCaptureExit, bundle: Bundle = .main) -> String {
        String(localized: String.LocalizationValue(exit.labelKey), bundle: bundle)
    }

    /// **La scène vide dit UNE ligne** (#13899, inventaire B13 du composer
    /// « scène d'abord ») : le geste qui commence, rien d'autre. Elle s'efface
    /// dès le premier objet posé.
    static var emptySceneLine: String {
        String(localized: "composer.scene.empty.line",
               defaultValue: "Maintenez la scène pour filmer", bundle: .main)
    }

    /// Ce que VoiceOver lit de la scène vide : la même ligne.
    static func emptySceneSpoken(_ hint: ComposerSceneQuickCapture.Hint) -> String {
        emptySceneLine
    }

    /// **Le cadenas** (#8671) — dit ce que le glissé FAIT.
    static var lockHint: String {
        String(localized: "composer.camera.lock.hint",
               defaultValue: "Glisser vers le cadenas pour verrouiller", bundle: .main)
    }

    /// Annoncé quand le verrou prend : le doigt peut partir.
    static var lockedAnnouncement: String {
        String(localized: "composer.camera.lock.done",
               defaultValue: "Enregistrement verrouillé", bundle: .main)
    }

    /// La tenue renonce : la prise précédente n'a pas fini de s'enregistrer (#9351).
    static var previousTakeStillSaving: String {
        String(localized: "composer.camera.previousTake.stillSaving",
               defaultValue: "La prise précédente s'enregistre encore", bundle: .main)
    }

    static var zoomLabel: String {
        String(localized: "composer.camera.zoom",
               defaultValue: "Zoom", bundle: .main)
    }

    /// Le facteur tel qu'on le lit sur un appareil photo : « 2,5× ».
    static func zoomValue(_ factor: CGFloat) -> String {
        Double(factor).formatted(.number.precision(.fractionLength(1))) + "×"
    }

    /// Un cran de la pastille, lu comme l'appareil photo : « 0,5× », « 1× », « 2× ».
    static func zoomPresetValue(_ factor: CGFloat) -> String {
        Double(factor).formatted(.number.precision(.fractionLength(0...1))) + "×"
    }

    static var flashIntensityLabel: String {
        String(localized: "composer.camera.flashIntensity",
               defaultValue: "Intensité du flash", bundle: .main)
    }

    static func flashIntensityValue(_ level: Double) -> String {
        (Double(ComposerFlashIntensity.percent(level)) / 100)
            .formatted(.percent.precision(.fractionLength(0)))
    }

    /// **Le libellé parlé dit l'ACTION, jamais la forme.** « Bouton rond
    /// corail » n'apprend rien ; « Prendre une photo » et « Arrêter
    /// l'enregistrement » disent ce qu'un appui fera — et ils diffèrent selon
    /// le mode, ce qu'un libellé unique ne pourrait pas rendre.
    static func shutterLabel(mode: ComposerSceneCameraMode,
                             stage: ComposerSceneCameraStage) -> String {
        if stage == .recording {
            return String(localized: "camera.record.stop",
                          defaultValue: "Arrêter l'enregistrement", bundle: .main)
        }
        switch mode {
        case .photo:
            return String(localized: "camera.capture.photo",
                          defaultValue: "Prendre une photo", bundle: .main)
        case .video, .handsFree:
            return String(localized: "camera.record.start",
                          defaultValue: "Démarrer l'enregistrement", bundle: .main)
        }
    }
}

/// **Ce que la croix du viseur rend** (#22114) : la scène du composeur, ou,
/// ouvert depuis une conversation qui n'en a pas, rien — la caméra se ferme.
nonisolated enum ComposerCaptureExit: Equatable, Sendable {
    case backToScene
    case closeCamera

    var labelKey: String {
        switch self {
        case .backToScene: return "composer.camera.disarm"
        case .closeCamera: return "composer.camera.close"
        }
    }
}

private struct CaptureExitKey: EnvironmentKey {
    static let defaultValue = ComposerCaptureExit.backToScene
}

extension EnvironmentValues {
    var captureExit: ComposerCaptureExit {
        get { self[CaptureExitKey.self] }
        set { self[CaptureExitKey.self] = newValue }
    }
}

/// **Le vocabulaire de la caméra plein écran** (vues A8–A10, #17109), dans sa
/// propre table `ComposerCamera.xcstrings` : « Quitter · ✓ Valider » comme
/// tout mode plein écran (loi 9), et le libellé du cadenas.
enum ComposerCameraCopy {
    /// Le bouton de gauche de l'en-tête : rien n'est pris, la scène revient.
    static var quit: String {
        String(localized: "composer.camera.quit", defaultValue: "Quitter", table: "ComposerCamera", bundle: .main)
    }

    /// Le bouton de droite : garder ce qui est pris et rendre la scène.
    static var validate: String {
        String(localized: "composer.camera.validate.mode", defaultValue: "Valider", table: "ComposerCamera", bundle: .main)
    }

    /// Le voile du viseur sous la galerie ouverte (#18709) : le toucher la referme.
    static var closeLibrary: String {
        String(localized: "composer.camera.library.close", defaultValue: "Fermer la galerie", table: "ComposerCamera", bundle: .main)
    }

    /// Les cibles du glisser d'un objet posé (#18712) : la copie en haut, la poubelle en bas.
    static var dragTargets: MeeshyDragTargetsLabels {
        MeeshyDragTargetsLabels(
            duplicate: String(localized: "composer.camera.drag.duplicate", defaultValue: "Dupliquer", table: "ComposerCamera", bundle: .main),
            duplicateHot: String(localized: "composer.camera.drag.duplicate.hot", defaultValue: "Lâcher pour dupliquer", table: "ComposerCamera", bundle: .main),
            remove: String(localized: "composer.camera.drag.remove", defaultValue: "Retirer", table: "ComposerCamera", bundle: .main),
            removeHot: String(localized: "composer.camera.drag.remove.hot", defaultValue: "Lâcher pour retirer", table: "ComposerCamera", bundle: .main))
    }

    /// Sous le cadenas, pendant la prise tenue (A9).
    static var handsFree: String {
        String(localized: "composer.camera.handsFree.label", defaultValue: "mains libres", table: "ComposerCamera", bundle: .main)
    }

    /// L'entrée « caméra d'abord » du tray des stories : prendre, puis composer.
    static var openCamera: String {
        String(localized: "composer.camera.open", defaultValue: "Caméra", table: "ComposerCamera", bundle: .main)
    }

    /// Le bouton du retardateur, à la voix : son nom, puis son réglage.
    static var selfTimerHint: String {
        String(localized: "composer.camera.selfTimer.hint",
               defaultValue: "Touchez pour passer à 3 s, 10 s ou désactivé", table: "ComposerCamera", bundle: .main)
    }
}
