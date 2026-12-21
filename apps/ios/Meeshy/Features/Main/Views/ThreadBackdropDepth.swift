import CoreGraphics
import MeeshyUI

// MARK: - La profondeur du fond du fil (#24363)
//
// Miroir du web (`apps/web/src/styles/thread-scene.css`, « LA PROFONDEUR DU
// FOND ») : une tuile droite suit le fil à ×0,25, et boucle sur sa période —
// `AppearanceTileDrift.translation` (SDK) donne `-(course mod période)`. La
// liste (`MessageListViewController.scrollViewDidScroll`) écrit la course dans
// `ConversationStateStore.backdropDrift`, la couche du motif la suit ; aucune
// vue SwiftUI ne l'observe. Scènes, dégradés, motifs tournés, couleurs et
// photos restent fixes : le SDK ne fait dériver qu'une tuile droite.

enum ThreadBackdropDepth {
    /// Le fond parcourt une période de tuile quand le fil en parcourt quatre.
    static let factor: CGFloat = 0.25

    /// La course du fond pour une position du fil INVERSÉ. En remontant l'historique, les messages
    /// DESCENDENT à l'écran (la distance au bas visuel croît) : le fond descend avec eux, quatre fois
    /// moins vite. Une course négative fait descendre la couche (`AppearanceTileDrift`).
    static func travel(distanceFromVisualBottom: CGFloat) -> CGFloat {
        -distanceFromVisualBottom * factor
    }

    /// La course pour l'offset brut de la liste inversée, dont le bas visuel est `-bottomInset`
    /// (`MessageListOffsetCompensationLaw`, la même loi que le bouton « dernier message »).
    static func travel(contentOffsetY: CGFloat, bottomInset: CGFloat) -> CGFloat {
        travel(distanceFromVisualBottom: MessageListOffsetCompensationLaw.distanceFromVisualBottom(contentOffsetY: contentOffsetY, bottomInset: bottomInset))
    }

    /// La source que le motif suit : aucune sous « Réduire les animations », le fond reste fixe.
    static func drift(_ source: AppearanceTileDriftSource?, reduceMotion: Bool) -> AppearanceTileDriftSource? {
        reduceMotion ? nil : source
    }
}
