import SwiftUI
import MeeshyUI

/// #17763 — le mouvement de la capsule de partage d'écran (loi 17 : rien
/// n'apparaît ni ne disparaît d'un coup). Transformation et opacité seulement ;
/// « Réduire les animations » remplace tout mouvement par un fondu court.
enum CallShareCapsuleMotion {
    /// Fondu de la fenêtre d'appel quand elle se monte ou se retire : le
    /// déploiement depuis la capsule et la contraction vers elle.
    /// #24303 — `fromForm` : la fenêtre prend le relais d'une forme déjà à l'écran (bannière étirée, vignette,
    /// bandeau), au même cadre ; elle paraît pleine d'un coup, sinon un fondu laisserait voir l'app entre les deux.
    nonisolated static func windowFade(reduceMotion: Bool, appearing: Bool, fromForm: Bool = false) -> TimeInterval {
        guard !reduceMotion else { return MeeshyGlassPillRecipe.reducedStowDuration }
        guard !(appearing && fromForm) else { return 0 }
        return appearing ? 0.22 : 0.18
    }

    /// Le même ressort que le morphisme du verre.
    static func swapAnimation(reduceMotion: Bool) -> Animation {
        MeeshyGlassPillRecipe.morphAnimation(reduceMotion: reduceMotion)
    }

    /// Ce qui entre et sort de la capsule quand le partage commence ou finit.
    static func swapTransition(reduceMotion: Bool) -> AnyTransition {
        reduceMotion ? .opacity : .opacity.combined(with: .scale(scale: CallWindowMotion.shortScale))
    }

    /// P18.4 · P18.8 — l'écran d'appel se contracte VERS l'appel réduit et se redéploie
    /// DEPUIS lui. La bannière vit en haut au centre : l'échelle part de là. Sans appel
    /// réduit vivant, l'échelle courte au centre. « Réduire les animations » : fondu seul.
    /// Miroir d'Android `CallShareCapsuleMotion.window` (#18449), mêmes vecteurs.
    nonisolated static func window(reduceMotion: Bool, capsuleLive: Bool) -> CallWindowMotion {
        if reduceMotion { return CallWindowMotion(scale: 1, pivotX: 0.5, pivotY: 0.5) }
        guard capsuleLive else { return CallWindowMotion(scale: CallWindowMotion.shortScale, pivotX: 0.5, pivotY: 0.5) }
        return CallWindowMotion(scale: CallWindowMotion.contractedScale, pivotX: 0.5, pivotY: 0)
    }

    /// P18.4 — depuis la bulle (forme déplaçable, propre à iOS), l'écran part du centre
    /// MESURÉ de la bulle, en fractions de l'écran, borné à l'écran. Sans mesure, la bannière.
    nonisolated static func window(reduceMotion: Bool, bubbleCenter: CGPoint, in size: CGSize) -> CallWindowMotion {
        guard !reduceMotion, size.width > 0, size.height > 0 else {
            return window(reduceMotion: reduceMotion, capsuleLive: true)
        }
        return CallWindowMotion(
            scale: CallWindowMotion.contractedScale,
            pivotX: min(max(bubbleCenter.x / size.width, 0), 1),
            pivotY: min(max(bubbleCenter.y / size.height, 0), 1)
        )
    }
}

extension CallShareCapsuleMotion {
    /// #24303 — rouvrir depuis une forme à l'écran (vignette, bandeau, bannière étirée) : l'écran part de ce cadre.
    /// « Réduire les animations » : fondu seul.
    nonisolated static func window(reduceMotion: Bool, from form: CallForm) -> CallWindowMotion {
        guard !reduceMotion, form.container.width > 0, form.container.height > 0 else {
            return window(reduceMotion: reduceMotion, capsuleLive: true)
        }
        return CallWindowMotion(
            scale: CallWindowMotion.contractedScale,
            pivotX: min(max(form.rect.midX / form.container.width, 0), 1),
            pivotY: min(max(form.rect.midY / form.container.height, 0), 1),
            form: form
        )
    }

    /// #24156 — réduire contracte l'écran VERS la forme d'arrivée : le bandeau en haut au
    /// centre, la vignette à son bord et à sa hauteur (fractions de l'écran, la vignette
    /// posée à mi-largeur de son palier le plus petit).
    static func window(
        reduceMotion: Bool,
        reducingTo mode: CallDisplayMode,
        bubbleEdge: BubbleHorizontalEdge,
        verticalFraction: CGFloat,
        tier: CallBubbleSizeTier = .small
    ) -> CallWindowMotion {
        window(reduceMotion: reduceMotion, reducingTo: mode, bubbleEdge: bubbleEdge, verticalFraction: verticalFraction, tier: tier,
               container: DeviceLayout.windowSize, safeTop: DeviceLayout.safeAreaTop, safeBottom: DeviceLayout.safeAreaBottom)
    }

    /// #24303 — la forme d'arrivée voyage avec le mouvement : l'écran devient la vignette ou le bandeau là où ils
    /// paraîtront, cadre et rayon compris.
    static func window(
        reduceMotion: Bool,
        reducingTo mode: CallDisplayMode,
        bubbleEdge: BubbleHorizontalEdge,
        verticalFraction: CGFloat,
        tier: CallBubbleSizeTier = .small,
        container: CGSize,
        safeTop: CGFloat,
        safeBottom: CGFloat
    ) -> CallWindowMotion {
        guard !reduceMotion else { return window(reduceMotion: true, capsuleLive: true) }
        guard case .bubble = mode else {
            let band = CallFormMorph.pillForm(container: container, top: safeTop, height: FloatingCallPillView.bandHeight)
            return CallWindowMotion(scale: CallWindowMotion.contractedScale, pivotX: 0.5, pivotY: 0, form: band)
        }
        let vignette = CallFormMorph.bubbleForm(
            container: container, safeTop: safeTop, safeBottom: safeBottom, edge: bubbleEdge,
            verticalFraction: verticalFraction, size: CallBubbleGestureResolver.size(for: tier)
        )
        return CallWindowMotion(
            scale: CallWindowMotion.contractedScale,
            pivotX: bubbleEdge == .trailing ? 0.85 : 0.15,
            pivotY: min(max(verticalFraction, 0), 1),
            form: vignette
        )
    }
}

/// L'échelle extrême de l'écran d'appel pendant son passage, et le point (fractions de
/// sa largeur et de sa hauteur) vers lequel il se contracte ou depuis lequel il se
/// déploie. `scale` = 1 : aucune mise à l'échelle, fondu seul.
nonisolated struct CallWindowMotion: Equatable, Sendable {
    static let contractedScale: CGFloat = 0.1
    static let shortScale: CGFloat = 0.92

    let scale: CGFloat
    let pivotX: CGFloat
    let pivotY: CGFloat
    /// #24303 — la forme réduite d'où l'écran part ou vers laquelle il va ; sans elle, l'échelle vers le pivot.
    var form: CallForm? = nil

    var anchor: UnitPoint { UnitPoint(x: pivotX, y: pivotY) }

    /// L'échelle vue à `progress` (0 = plein écran, 1 = contracté).
    func scale(at progress: CGFloat) -> CGFloat {
        1 - (1 - scale) * progress
    }
}
