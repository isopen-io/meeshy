import CoreGraphics
import Foundation
import SwiftUI
import MeeshyUI

/// **Un appel réduit n'a qu'une forme à la fois, et passe de l'une à l'autre
/// par des gestes élastiques** (#24156, directive porteur).
///
/// - Réduire une VIDÉO mène à la vignette flottante (`.bubble`) : l'image de
///   l'autre reste sous les yeux. Réduire un AUDIO mène au bandeau du haut
///   (`.pip`) : il n'y a rien à regarder.
/// - La vignette poussée contre le bord haut devient le bandeau, la vidéo de
///   l'autre à la place de son avatar ; le bandeau tiré vers le bas redevient
///   la vignette. Les deux passages suivent le doigt et résistent comme un
///   élastique, jusqu'au lâcher qui décide.
nonisolated enum CallReducedForm {
    /// La forme réduite d'un appel, selon qu'il porte de la vidéo.
    static func reducedMode(isVideo: Bool) -> CallDisplayMode {
        isVideo ? .bubble : .pip
    }

    // MARK: - La vignette contre le bord haut

    /// La bande, sous le haut de la zone sûre, que la vignette au repos laisse
    /// libre : elle s'y repose quand la poussée vers le bandeau n'a pas suffi.
    static let dockZone: CGFloat = 56

    /// 0 tant que la vignette n'a pas touché le bord, puis la poussée qui continue :
    /// ce que la vignette montre de sa transformation en bandeau pendant le glissé.
    /// `topEdge` est le haut de la vignette sous le doigt, mesuré depuis le haut de la
    /// zone sûre, négatif au-delà du bord.
    static func dockProgress(topEdge: CGFloat) -> CGFloat {
        CallDockMorph.progress(topEdge: topEdge)
    }

    /// Au lâcher (#24365) : la vignette forcée au-delà du bord, ou qu'un jet franc y
    /// emmène, devient le bandeau ; toucher le bord ou le pousser à peine la repose dessous.
    static func vignetteRelease(topEdge: CGFloat, predictedTopEdge: CGFloat) -> CallVignetteRelease {
        -topEdge >= CallDockMorph.dockCourse || -predictedTopEdge >= CallDockMorph.flickCourse ? .dock : .stay
    }

    /// Le glissé vertical de la vignette : le doigt la mène jusqu'au bord haut
    /// (`room`, la place qui l'en sépare), puis elle résiste.
    static func elasticVerticalTranslation(_ translation: CGFloat, room: CGFloat) -> CGFloat {
        let limit = -max(room, 0)
        guard translation < limit else { return translation }
        return limit - CallElastic.rubberBand(limit - translation, dimension: 120)
    }

    // MARK: - Le bandeau tiré vers le bas

    /// La course du doigt qui détache le bandeau en vignette : il faut tirer avec force (#24365).
    static let undockCourse: CGFloat = 160

    /// Le bandeau suit le doigt vers le bas avec résistance ; vers le haut, il
    /// ne bouge pas (il est déjà contre le bord).
    static func pillPullOffset(_ translation: CGFloat) -> CGFloat {
        guard translation > 0 else { return 0 }
        return CallElastic.rubberBand(translation, dimension: 80)
    }

    static func pillRelease(translation: CGFloat, predicted: CGFloat) -> CallPillRelease {
        guard translation > 0 else { return .settle }
        return translation >= undockCourse || predicted >= undockCourse * 1.5 ? .undock : .settle
    }

    /// La vignette détachée du bandeau se pose juste sous le haut, du côté où
    /// elle était (fraction de la hauteur sûre).
    static let undockedVerticalFraction: CGFloat = 0.12
}

/// **#24309 — la vignette DEVIENT le bandeau sous le doigt, et le bandeau tiré redevient la vignette.**
///
/// Une progression (0 = la vignette, 1 = le bandeau) donne le cadre, le rayon et la part du visage du bandeau ;
/// les deux gestes la lisent, dans un sens puis dans l'autre. Avant le lâcher, on voit déjà la forme qu'on aura.
nonisolated enum CallDockMorph {
    /// #24365 — la poussée au-delà du bord haut, une fois la vignette à son contact, qui en fait le bandeau.
    static let dockCourse: CGFloat = 48
    /// La sur-course qu'un jet franc vers le haut promet au lâcher.
    static let flickCourse: CGFloat = 160

    static func progress(topEdge: CGFloat) -> CGFloat {
        clamped(-topEdge / dockCourse)
    }

    static func frame(from vignette: CGRect, to band: CGRect, progress: CGFloat) -> CGRect {
        let p = clamped(progress)
        return CGRect(
            x: vignette.minX + (band.minX - vignette.minX) * p,
            y: vignette.minY + (band.minY - vignette.minY) * p,
            width: vignette.width + (band.width - vignette.width) * p,
            height: vignette.height + (band.height - vignette.height) * p
        )
    }

    /// Le cadre du bandeau visé : celui que le vrai bandeau a mesuré, sinon la forme attendue.
    static func band(measured: CGRect?, fallback: CGRect) -> CGRect {
        guard let measured, measured.width > 0, measured.height > 0 else { return fallback }
        return measured
    }

    static func cornerRadius(from vignette: CGFloat, to band: CGFloat, progress: CGFloat) -> CGFloat {
        vignette + (band - vignette) * clamped(progress)
    }

    /// Le visage du bandeau (sa couleur, « nom · durée ») apparaît sur la seconde moitié du passage.
    static func bandFaceOpacity(progress: CGFloat) -> Double {
        Double(clamped((progress - 0.5) * 2))
    }

    /// #24352 — le visage de la vignette (l'image ou l'avatar de l'autre) s'efface avant que celui du bandeau monte :
    /// plein jusqu'au quart, nul à la moitié. Jamais deux avatars empilés.
    static func vignetteFaceOpacity(progress: CGFloat) -> Double {
        Double(1 - clamped((progress - 0.25) * 4))
    }

    /// Le bandeau tiré : 1 au seuil où le lâcher le détache, la forme est alors déjà la vignette.
    static func pullProgress(offset: CGFloat) -> CGFloat {
        let undocking = CallReducedForm.pillPullOffset(CallReducedForm.undockCourse)
        guard undocking > 0 else { return 0 }
        return clamped(offset / undocking)
    }

    private static func clamped(_ value: CGFloat) -> CGFloat {
        min(max(value, 0), 1)
    }
}

/// #24309 — le cadre réel du bandeau du haut, dans les coordonnées de la fenêtre, publié par le bandeau
/// lui-même : la vignette poussée vers le haut vise exactement ce cadre.
@MainActor
final class CallBandGeometry {
    nonisolated deinit {}
    static let shared = CallBandGeometry()
    var frame: CGRect?
}

nonisolated enum CallVignetteRelease: Equatable, Sendable {
    case dock
    case stay
}

nonisolated enum CallPillRelease: Equatable, Sendable {
    case undock
    case settle
}

/// La résistance des bords d'UIScrollView : le déplacement rendu croît de moins
/// en moins vite avec la course du doigt, sans jamais dépasser `dimension`.
nonisolated enum CallElastic {
    static func rubberBand(_ distance: CGFloat, dimension: CGFloat, coefficient: CGFloat = 0.55) -> CGFloat {
        guard distance > 0, dimension > 0 else { return 0 }
        return (1 - 1 / (distance * coefficient / dimension + 1)) * dimension
    }
}

/// Les ressorts des passages entre formes : assez souples pour qu'on voie le
/// rebond élastique, assez amortis pour ne pas trembler.
enum CallReducedFormMotion {
    static let dockSpring = MeeshyAnimation.callDock
    static let undockSpring = MeeshyAnimation.callUndock
}

/// #24156 — un glissé sur le bandeau se lit une fois, à son départ : vers le bas,
/// il TIRE la vignette hors du bandeau ; de côté, il le replie (#17731).
nonisolated enum CallPillDragAxis: Equatable, Sendable {
    case pull
    case swipe

    static func of(_ translation: CGSize) -> CallPillDragAxis {
        translation.height > abs(translation.width) ? .pull : .swipe
    }
}

// MARK: - #24389 La fin d'un appel réduit

/// La vignette telle que l'écran la montre : l'appel qu'elle porte, si elle se voit, et où elle est posée.
struct CallReducedSnapshot: Equatable, Sendable {
    var callId: String?
    var isShowing: Bool
    var edge: BubbleHorizontalEdge
    var verticalFraction: CGFloat
}

/// La sortie de la vignette : elle rétrécit vers son ancre en s'effaçant.
struct CallReducedExit: Equatable {
    let scale: CGFloat
    let opacity: Double
    let anchor: UnitPoint
}

/// **#24389 — l'autre raccroche pendant que l'appel est réduit : la vignette DIT la fin, puis se résorbe.**
///
/// Elle disparaissait d'une image : sa fenêtre se retirait dès `.ended`, et la vignette elle-même ne se montrait
/// qu'à un appel actif. Elle garde désormais sa place pendant `.ended` : « Appel terminé » et la durée, le
/// vocabulaire de la carte de fin du plein écran, puis un rétrécissement vers son bord, au ressort `morph` du kit.
/// Le tout tient dans la tenue de `.ended` (`QualityThresholds.callEndSettleSeconds`).
enum CallReducedEnding {
    /// Le temps de lire « Appel terminé · 01:28 ».
    static let holdSeconds: TimeInterval = 0.9
    static let exitScale: CGFloat = 0.6

    /// La vignette qu'on voyait quand l'appel s'est terminé, à la place où elle était — `nil` si rien ne se voyait,
    /// si l'appel continue, ou si elle portait un autre appel.
    static func farewell(from shown: CallReducedSnapshot, to now: CallReducedSnapshot, callState: CallState) -> CallReducedSnapshot? {
        guard callState.isEnded, shown.isShowing, !now.isShowing, shown.callId == now.callId else { return nil }
        return shown
    }

    /// Le motif de la carte de fin ; un échec, dont le détail ne tient pas dans une vignette, s'y dit « terminé ».
    static func title(for callState: CallState) -> String? {
        guard case .ended(let reason) = callState else { return nil }
        if case .failed = reason { return CallEndedCopy.text(.remote) }
        return CallEndedCopy.text(reason)
    }

    /// Le mouvement du kit qui porte l'arrivée de « Appel terminé » et la sortie.
    static let motion: MeeshyMotionToken = .morph

    static func exitSeconds(reduce: Bool) -> TimeInterval {
        Double(MeeshyMotionRecipe.resolve(token: motion, reduce: reduce).effectiveDurationMilliseconds) / 1000
    }

    static func exit(edge: BubbleHorizontalEdge, reduce: Bool) -> CallReducedExit {
        CallReducedExit(scale: reduce ? 1 : exitScale, opacity: 0, anchor: edge == .trailing ? .trailing : .leading)
    }
}

// MARK: - #24388 Décrocher par le bouton vert : la bannière DEVIENT la vignette

/// Le relais que la bannière laisse au décroché : l'appel qu'il sert et le cadre de la carte.
struct CallBannerArrival: Equatable, Sendable {
    let callId: String?
    let form: CallForm
}

/// Comment la bannière d'appel entrant se retire.
enum CallInAppBannerExit: Equatable, Sendable {
    case slide
    case fade
    case handOff
}

/// **#24388 — décroché par le bouton vert, la bannière devient la vignette, en morphe et fondu.**
///
/// Elle remontait en s'effaçant pendant que la vignette paraissait à son bord, vide jusqu'à la première image de
/// l'autre. La carte laisse désormais son cadre et son rayon à la vignette, qui en part dans la même image et se
/// pose à sa place au ressort `morph` du kit ; le verre de la carte se fond en chemin. « Réduire les animations » :
/// la bannière s'efface et la vignette paraît, un fondu seul.
enum CallBannerAnswerMorph {
    static let motion: MeeshyMotionToken = .morph

    static func arrival(
        callId: String?,
        bannerFrame: CGRect,
        cornerRadius: CGFloat,
        container: CGSize,
        answersInVideo: Bool,
        reduceMotion: Bool
    ) -> CallBannerArrival? {
        guard answersInVideo, !reduceMotion, bannerFrame.width > 0, bannerFrame.height > 0 else { return nil }
        return CallBannerArrival(callId: callId, form: CallForm(rect: bannerFrame, cornerRadius: cornerRadius, container: container))
    }

    /// Le relais ne sert que l'appel pour lequel il a été posé.
    static func accepts(_ arrival: CallBannerArrival?, currentCallId: String?) -> CallBannerArrival? {
        guard let arrival, arrival.callId == currentCallId else { return nil }
        return arrival
    }

    /// 1 = la carte de la bannière, 0 = la vignette.
    static func frame(vignette: CGRect, banner: CGRect, progress: CGFloat) -> CGRect {
        CallDockMorph.frame(from: vignette, to: banner, progress: progress)
    }

    static func cornerRadius(vignette: CGFloat, banner: CGFloat, progress: CGFloat) -> CGFloat {
        CallDockMorph.cornerRadius(from: vignette, to: banner, progress: progress)
    }

    /// Le verre de la carte : plein au départ, fondu à l'arrivée.
    static func veilOpacity(progress: CGFloat) -> Double {
        Double(min(max(progress, 0), 1))
    }

    static func bannerExit(handingOff: Bool, reduceMotion: Bool) -> CallInAppBannerExit {
        guard CallInAppBannerMotion.slides(reduceMotion: reduceMotion) else { return .fade }
        return handingOff ? .handOff : .slide
    }

    static func seconds(reduce: Bool) -> TimeInterval {
        Double(MeeshyMotionRecipe.resolve(token: motion, reduce: reduce).effectiveDurationMilliseconds) / 1000
    }

    /// La carte qui relaie reste montée : retirée sous une animation, elle restait par-dessus la forme qui en part.
    static func keepsCard(isShowing: Bool, handingOff: Bool) -> Bool {
        isShowing || handingOff
    }

    /// Invisible dès l'image où la vignette paraît.
    static func cardOpacity(isShowing: Bool) -> Double {
        isShowing ? 1 : 0
    }
}
