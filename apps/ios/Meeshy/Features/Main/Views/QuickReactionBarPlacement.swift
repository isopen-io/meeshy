import CoreGraphics
import MeeshyUI

// MARK: - Quick Reaction Bar Placement

/// Pure geometry helper deciding where the floating quick-reaction bar sits
/// relative to the bubble that opened it. Kept free of SwiftUI/UIKit view
/// types (only `CGRect`/`CGFloat`) so it is unit-testable in isolation.
enum QuickReactionBarPlacement {
    /// Vertical gap between the bubble cell and the reaction bar. Generous on
    /// purpose so the message's own reaction stickers — which bleed a few
    /// points below the bubble — stay fully visible above the bar.
    static let bubbleGap: CGFloat = 16
    /// Rough height of the emoji-only quick-reaction bar, used to clamp the
    /// bar so it never clips past the screen's bottom edge.
    static let estimatedEmojiBarHeight: CGFloat = 56
    /// Clearance kept below the floating conversation header so the bar never
    /// tucks under the header chrome for a message near the top.
    static let headerClearance: CGFloat = 96

    /// La marge qui borne la barre à l'écran, des deux côtés.
    static let screenMargin: CGFloat = MeeshySpacing.lg

    enum Side: Equatable { case leading, trailing }

    /// Le côté de la barre et l'abscisse (0…1, physique) d'où part son rebond.
    struct Horizontal: Equatable {
        let side: Side
        let scaleAnchorX: CGFloat
    }

    /// La barre paraît près de la bulle qui l'ouvre (#21691) : au DÉBUT de la
    /// bulle pour un message reçu, à sa FIN pour un envoyé. Le côté est logique
    /// (la mise en page le reflète en lecture de droite à gauche) ; l'ancre du
    /// rebond est physique, donc reflétée ici. Message introuvable : le début.
    static func horizontal(isMe: Bool?, isRightToLeft: Bool) -> Horizontal {
        let side: Side = isMe == true ? .trailing : .leading
        let isPhysicalRight = (side == .trailing) != isRightToLeft
        return Horizontal(side: side, scaleAnchorX: isPhysicalRight ? 1 : 0)
    }

    struct Result: Equatable {
        /// Top padding inside the placement container — positions the bar
        /// just below the tapped bubble.
        let inset: CGFloat
    }

    /// Computes the top inset that places the floating quick-reaction bar
    /// just below the tapped bubble. The bar ALWAYS sits below the bubble;
    /// for a message pinned to the bottom it simply floats over the composer
    /// zone (the full-screen backdrop dismisses it on tap). The inset is
    /// clamped so the bar stays fully on-screen — never under the header,
    /// never clipped past the bottom edge.
    /// - Parameters:
    ///   - anchor: bubble cell frame, same coordinate space as `container`
    ///     (`nil` → bar pinned just above the composer, legacy fallback).
    ///   - container: the placement container frame.
    ///   - barHeight: estimated bar height, for the bottom-edge clamp.
    ///   - topLimit: clearance kept below the container's top edge.
    ///   - composerHeight: composer height — used only by the no-anchor fallback.
    ///   - gap: spacing between the bubble and the bar.
    static func compute(
        anchor: CGRect?,
        container: CGRect,
        barHeight: CGFloat,
        topLimit: CGFloat,
        composerHeight: CGFloat,
        gap: CGFloat
    ) -> Result {
        guard let anchor, container.height > 0 else {
            // No realised cell — fall back to just above the composer.
            let fallback = container.height - composerHeight - gap - barHeight
            return Result(inset: max(topLimit, fallback))
        }
        let belowTop = anchor.maxY + gap
        // Clamp so the bar stays fully on-screen: never under the header,
        // never clipped past the bottom edge.
        let maxTop = container.maxY - barHeight
        let clamped = min(max(belowTop, container.minY + topLimit), maxTop)
        return Result(inset: clamped - container.minY)
    }

    /// **La barre ARMÉE par l'appui long se pose AU-DESSUS de la bulle**
    /// (#25117, règle 3) : sous elle, il n'y a que la bannière de réponse et le
    /// clavier qui montent. Bulle cachée par le composeur ou sortie par le haut :
    /// la barre se pose juste au-dessus de la bannière de réponse, jamais dans
    /// le vide, et jamais sous l'en-tête.
    /// - Parameter bottomClearance: ce que le fond laisse au doigt en bas
    ///   (`QuickReactionArming.composerClearance`).
    static func computeArmed(
        anchor: CGRect?,
        container: CGRect,
        barHeight: CGFloat,
        topLimit: CGFloat,
        bottomClearance: CGFloat,
        gap: CGFloat
    ) -> Result {
        let ceiling = container.minY + topLimit
        let visibleBottom = container.maxY - bottomClearance
        let floor = max(ceiling, visibleBottom - gap - barHeight)
        guard let anchor, container.height > 0, anchor.maxY > ceiling, anchor.minY < visibleBottom else {
            return Result(inset: floor - container.minY)
        }
        let above = anchor.minY - gap - barHeight
        return Result(inset: min(max(above, ceiling), floor) - container.minY)
    }

    /// **Ce qui manque à la barre armée pour tenir AU-DESSUS de la bulle**
    /// (#25182, retour porteur : « positionner le message correctement de sorte
    /// que la rail de réaction au-dessus soit toujours visible »). Une bulle
    /// haute, que le clavier remonte encore, laissait la barre bornée sous
    /// l'en-tête, posée SUR la bulle. Le fil descend de cette distance ; une
    /// bulle sortie par le haut revient sous la barre.
    static func roomShortfall(
        anchor: CGRect?,
        container: CGRect,
        barHeight: CGFloat,
        topLimit: CGFloat,
        gap: CGFloat
    ) -> CGFloat {
        guard let anchor, container.height > 0 else { return 0 }
        let needed = container.minY + topLimit + barHeight + gap
        return max(0, needed - anchor.minY)
    }
}

