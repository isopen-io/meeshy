import CoreGraphics
import SwiftUI

/// Une forme d'appel posée à l'écran : son cadre et son rayon, en points de la fenêtre `container`.
nonisolated struct CallForm: Equatable, Sendable {
    let rect: CGRect
    let cornerRadius: CGFloat
    let container: CGSize
}

/// Ce que l'écran d'appel applique à une progression donnée : échelle, déplacement, découpe et opacité.
/// `clip` vaut `nil` quand rien ne découpe au-delà du bord de l'écran.
nonisolated struct CallFormShape: Equatable, Sendable {
    let scale: CGFloat
    let anchor: UnitPoint
    let offset: CGSize
    let clip: CGRect?
    let cornerRadius: CGFloat
    let opacity: Double
}

/// **#24303 — une forme d'appel devient la suivante sous les yeux.**
///
/// Décrocher en tirant la bannière, réduire par (v), rouvrir depuis la vignette ou le bandeau : le cadre, le rayon
/// et le contenu passent ENSEMBLE du plein écran (progression 0) à la forme réduite (progression 1). Le contenu
/// remplit la forme, centré sur elle ; le rayon se redresse jusqu'à l'écran carré. La progression est bornée aux
/// deux bouts : le ressort se pose sans dépasser ni le plein écran ni la forme.
nonisolated enum CallFormMorph {
    static func frame(of form: CallForm, progress: CGFloat) -> CGRect {
        let p = clamped(progress)
        let full = CGRect(origin: .zero, size: form.container)
        return CGRect(
            x: full.minX + (form.rect.minX - full.minX) * p,
            y: full.minY + (form.rect.minY - full.minY) * p,
            width: full.width + (form.rect.width - full.width) * p,
            height: full.height + (form.rect.height - full.height) * p
        )
    }

    static func cornerRadius(of form: CallForm, progress: CGFloat) -> CGFloat {
        form.cornerRadius * clamped(progress)
    }

    /// L'échelle qui remplit `frame` sans bande vide, comme une vidéo qui couvre son cadre.
    static func contentScale(container: CGSize, frame: CGRect) -> CGFloat {
        guard container.width > 0, container.height > 0 else { return 1 }
        return max(frame.width / container.width, frame.height / container.height)
    }

    static func shape(of motion: CallWindowMotion, progress: CGFloat) -> CallFormShape {
        guard let form = motion.form else {
            return CallFormShape(scale: motion.scale(at: progress), anchor: motion.anchor, offset: .zero,
                                 clip: nil, cornerRadius: 0, opacity: 1 - 0.55 * Double(progress))
        }
        let rect = Self.frame(of: form, progress: progress)
        return CallFormShape(
            scale: contentScale(container: form.container, frame: rect),
            anchor: .center,
            offset: CGSize(width: rect.midX - form.container.width / 2, height: rect.midY - form.container.height / 2),
            clip: rect,
            cornerRadius: cornerRadius(of: form, progress: progress),
            opacity: 1
        )
    }

    /// La vignette là où elle flottera : même centre, même taille, même rayon que `CallBubbleView`.
    @MainActor static func bubbleForm(container: CGSize, safeTop: CGFloat, safeBottom: CGFloat, edge: BubbleHorizontalEdge,
                           verticalFraction: CGFloat, size: CGSize) -> CallForm {
        let center = CallBubbleGestureResolver.center(container: container, safeTop: safeTop, safeBottom: safeBottom,
                                                      edge: edge, verticalFraction: verticalFraction, size: size)
        let rect = CGRect(x: center.x - size.width / 2, y: center.y - size.height / 2, width: size.width, height: size.height)
        return CallForm(rect: rect, cornerRadius: CallBubbleGestureResolver.rectangleCornerRadius, container: container)
    }

    /// Le bandeau du haut, d'un bord à l'autre, sous l'encart haut.
    static func pillForm(container: CGSize, top: CGFloat, height: CGFloat) -> CallForm {
        CallForm(rect: CGRect(x: 0, y: top, width: container.width, height: height), cornerRadius: 0, container: container)
    }

    private static func clamped(_ progress: CGFloat) -> CGFloat {
        min(max(progress, 0), 1)
    }
}

/// La découpe d'une forme posée n'importe où dans l'écran ; sans cadre, l'écran entier.
nonisolated struct CallFormClip: Shape {
    let frame: CGRect?
    let cornerRadius: CGFloat

    func path(in rect: CGRect) -> Path {
        Path(roundedRect: frame ?? rect, cornerRadius: cornerRadius, style: .continuous)
    }
}
