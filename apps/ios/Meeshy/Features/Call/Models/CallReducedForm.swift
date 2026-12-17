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

    /// La bande, sous le haut de la zone sûre, où la vignette commence à se
    /// fondre dans le bandeau.
    static let dockZone: CGFloat = 56

    /// 0 loin du bord, 1 contre lui : ce que la vignette montre de sa
    /// transformation en bandeau pendant le glissé. `topEdge` est le haut de la
    /// vignette mesuré depuis le haut de la zone sûre.
    static func dockProgress(topEdge: CGFloat) -> CGFloat {
        min(max(1 - topEdge / dockZone, 0), 1)
    }

    /// Au lâcher : la vignette qui touche le bord, ou qu'un jet y emmène,
    /// devient le bandeau.
    static func vignetteRelease(topEdge: CGFloat, predictedTopEdge: CGFloat) -> CallVignetteRelease {
        min(topEdge, predictedTopEdge) <= dockZone * 0.25 ? .dock : .stay
    }

    /// Le glissé vertical de la vignette : le doigt la mène jusqu'au bord haut
    /// (`room`, la place qui l'en sépare), puis elle résiste.
    static func elasticVerticalTranslation(_ translation: CGFloat, room: CGFloat) -> CGFloat {
        let limit = -max(room, 0)
        guard translation < limit else { return translation }
        return limit - CallElastic.rubberBand(limit - translation, dimension: 120)
    }

    // MARK: - Le bandeau tiré vers le bas

    /// La course du doigt qui détache le bandeau en vignette.
    static let undockCourse: CGFloat = 90

    /// Le bandeau suit le doigt vers le bas avec résistance ; vers le haut, il
    /// ne bouge pas (il est déjà contre le bord).
    static func pillPullOffset(_ translation: CGFloat) -> CGFloat {
        guard translation > 0 else { return 0 }
        return CallElastic.rubberBand(translation, dimension: 160)
    }

    static func pillRelease(translation: CGFloat, predicted: CGFloat) -> CallPillRelease {
        guard translation > 0 else { return .settle }
        return translation >= undockCourse || predicted >= undockCourse * 1.5 ? .undock : .settle
    }

    /// La vignette détachée du bandeau se pose juste sous le haut, du côté où
    /// elle était (fraction de la hauteur sûre).
    static let undockedVerticalFraction: CGFloat = 0.12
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
