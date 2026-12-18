import CoreGraphics
import Foundation

/// **#24310 — la dernière forme réduite d'un appel : la pilule de bord.**
///
/// La vignette poussée contre un bord gauche ou droit (en forçant au-delà, ou d'un jet franc) devient une
/// pilule à coins arrondis collée à ce bord, qui porte le réseau et la durée. Elle glisse le long du bord ;
/// tirée hors du bord, elle redevient la vignette. Les deux passages suivent le doigt (progression 0 = la
/// vignette, 1 = la pilule) ; le lâcher ne fait que finir le mouvement.
nonisolated enum CallEdgePill {
    static let size = CGSize(width: 104, height: 36)
    static var cornerRadius: CGFloat { size.height / 2 }

    /// La course, au-delà du bord, qui change la vignette en pilule. #24371 — le doigt s'arrête au bord de l'écran :
    /// la petite vignette (90 pt) tenue près de son centre ne le dépasse que d'une demi-largeur. À 48, une poussée
    /// lente n'atteignait jamais la pilule et la vignette revenait au lâcher.
    static let pushCourse: CGFloat = 28
    /// La course, hors du bord, qui rend la vignette.
    static let pullOffCourse: CGFloat = 72
    /// Un jet qui emmènerait la forme aussi loin décide sans forcer.
    static let flickCourse: CGFloat = 160
    /// #24371 — la part du morphe que le doigt porte ; le ressort du lâcher joue le reste. Le doigt menait la forme
    /// jusqu'au bout, et le lâcher n'avait plus rien à animer.
    static let fingerShare: CGFloat = 0.5

    /// Le bord le plus proche et de combien la vignette le dépasse (0 tant qu'elle est dans l'écran).
    static func overshoot(of frame: CGRect, containerWidth: CGFloat) -> (edge: BubbleHorizontalEdge, amount: CGFloat) {
        let pastLeft = -frame.minX
        let pastRight = frame.maxX - containerWidth
        guard pastLeft > pastRight else { return (.trailing, max(pastRight, 0)) }
        return (.leading, max(pastLeft, 0))
    }

    static func pushProgress(overshoot: CGFloat) -> CGFloat {
        clamped(overshoot / pushCourse) * fingerShare
    }

    static func becomesPill(overshoot: CGFloat, predictedOvershoot: CGFloat) -> Bool {
        overshoot >= pushCourse || predictedOvershoot >= flickCourse
    }

    /// La pilule collée à son bord, centrée sur `centerY`, sans quitter la zone sûre.
    static func frame(edge: BubbleHorizontalEdge, centerY: CGFloat, containerSize: CGSize, safeTop: CGFloat, safeBottom: CGFloat) -> CGRect {
        let lowest = containerSize.height - safeBottom - size.height
        let top = min(max(centerY - size.height / 2, safeTop), max(lowest, safeTop))
        let x: CGFloat
        switch edge {
        case .leading: x = 0
        case .trailing: x = containerSize.width - size.width
        }
        return CGRect(x: x, y: top, width: size.width, height: size.height)
    }

    /// De combien le doigt écarte la pilule de son bord (0 vers le bord).
    static func away(translationX: CGFloat, edge: BubbleHorizontalEdge) -> CGFloat {
        switch edge {
        case .leading: return max(translationX, 0)
        case .trailing: return max(-translationX, 0)
        }
    }

    static func pullOffProgress(away: CGFloat) -> CGFloat {
        clamped(away / pullOffCourse) * fingerShare
    }

    static func leavesEdge(away: CGFloat, predictedAway: CGFloat) -> Bool {
        away >= pullOffCourse || predictedAway >= flickCourse
    }

    /// #24366 — un onglet collé au bord : chaque coin passe du rayon de la vignette au sien, 0 côté bord de
    /// l'écran, le rayon de la pilule côté intérieur.
    static func corners(edge: BubbleHorizontalEdge, from vignetteRadius: CGFloat, progress: CGFloat) -> CallEdgeCorners {
        let p = clamped(progress)
        let outer = vignetteRadius * (1 - p)
        let inner = vignetteRadius + (cornerRadius - vignetteRadius) * p
        switch edge {
        case .leading: return CallEdgeCorners(topLeading: outer, bottomLeading: outer, bottomTrailing: inner, topTrailing: inner)
        case .trailing: return CallEdgeCorners(topLeading: inner, bottomLeading: inner, bottomTrailing: outer, topTrailing: outer)
        }
    }

    /// #24371 — la forme du moment entre la vignette (0) et la pilule (1) : son cadre, ses coins, sa progression.
    /// La vue l'anime d'un bloc, si bien que chaque image du ressort est une forme intermédiaire.
    static func pose(vignette: CGRect, pill: CGRect, edge: BubbleHorizontalEdge, vignetteRadius: CGFloat, progress: CGFloat) -> CallEdgeMorphPose {
        let p = clamped(progress)
        return CallEdgeMorphPose(
            frame: CallDockMorph.frame(from: vignette, to: pill, progress: p),
            corners: corners(edge: edge, from: vignetteRadius, progress: p),
            progress: p
        )
    }

    private static func clamped(_ value: CGFloat) -> CGFloat {
        min(max(value, 0), 1)
    }
}

/// #24371 — UNE forme porte la vignette et la pilule de bord : cadre, coins et progression s'animent ensemble.
nonisolated struct CallEdgeMorphPose: Equatable, Sendable {
    var frame: CGRect
    var corners: CallEdgeCorners
    var progress: CGFloat
}

/// Les quatre rayons de la vignette qui devient la pilule de bord (iOS 16 : sans `RectangleCornerRadii`).
nonisolated struct CallEdgeCorners: Equatable, Sendable {
    let topLeading: CGFloat
    let bottomLeading: CGFloat
    let bottomTrailing: CGFloat
    let topTrailing: CGFloat

    static func uniform(_ radius: CGFloat) -> CallEdgeCorners {
        CallEdgeCorners(topLeading: radius, bottomLeading: radius, bottomTrailing: radius, topTrailing: radius)
    }

    var smallest: CGFloat {
        min(topLeading, bottomLeading, bottomTrailing, topTrailing)
    }
}
