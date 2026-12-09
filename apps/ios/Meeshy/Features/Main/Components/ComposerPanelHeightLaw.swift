import CoreGraphics
import SwiftUI

/// Hauteur du panneau (+) du composeur — source unique, testée dans
/// `ComposerPanelHeightLawTests` (#8869).
///
/// Le panneau prend la place du clavier : il en reprend la dernière hauteur
/// connue pour que la ligne de saisie ne bouge pas au va-et-vient clavier ↔
/// panneau. Deux défauts s'y cumulaient :
/// - l'observateur lisait `fenêtre - endFrame.origin.y` pour TOUTE trame. Une
///   trame nulle (`CGRect.zero`, que UIKit émet à certaines transitions) valait
///   donc un « clavier » de la hauteur de la fenêtre, gravé comme dernière
///   hauteur connue ; un clavier flottant, la distance entre son bord haut et
///   le bas de l'écran ;
/// - rien ne bornait le panneau : cette hauteur périmée le faisait monter
///   jusqu'à pousser le composeur sous la barre d'état.
///
/// `nonisolated` : la cible infère `@MainActor` par défaut, et les tests
/// synchrones non isolés doivent pouvoir appeler la loi (même précédent que
/// `ComposerLibraryHandoff`).
nonisolated enum ComposerPanelHeightLaw {
    /// Le panneau ne dépasse jamais cette fraction de la fenêtre. Un clavier
    /// d'iPhone en portrait en occupe ~38 %, celui d'un iPad ~34 % : 55 % laisse
    /// passer tout clavier réel et arrête toute hauteur aberrante.
    static let maxWindowRatio: CGFloat = 0.55

    /// Ce qui doit rester visible au-dessus du panneau, hors zones sûres : la
    /// barre d'outils du composeur, sa ligne de saisie et un bandeau de
    /// conversation. Sur un écran court (paysage) ce plafond l'emporte.
    static let composerChromeReserve: CGFloat = 180

    /// L'en-tête de l'écran qui porte la barre (titre de la conversation,
    /// île) : il reste visible au-dessus du composeur à la grande hauteur.
    static let hostHeaderAllowance: CGFloat = 72

    /// La réserve de la grande hauteur : la barre MESURÉE au-dessus du panneau
    /// plus l'en-tête de l'hôte, jamais moins que la réserve fixe. Trois pièces
    /// jointes, un en-tête de réponse ou un Dynamic Type d'accessibilité
    /// grandissent la barre : la grande hauteur recule d'autant (#22694).
    static func chromeReserve(measuredChrome: CGFloat) -> CGFloat {
        max(composerChromeReserve, measuredChrome + hostHeaderAllowance)
    }

    /// Le plancher de la grille des médias récents : sa largeur, pas l'appareil. Une colonne de largeur iPhone
    /// (Slide Over, Split View étroit, petite fenêtre Stage Manager) garde le plancher d'iPhone.
    static func recentMediaFloor(horizontalSizeClass: UserInterfaceSizeClass?) -> CGFloat {
        horizontalSizeClass == .regular ? 460 : 324
    }

    /// Le clavier d'un champ DU panneau (question du sondage, recherche d'un
    /// lieu) : sa hauteur VIVANTE dès qu'il est levé — la dernière connue peut
    /// être le repli ou un clavier sans suggestions, et la barre passait alors
    /// sous l'en-tête de l'écran (#22866) ; avant qu'il ne monte, la dernière connue.
    static func fieldKeyboardHeight(live: CGFloat, lastKnown: CGFloat) -> CGFloat {
        live > 0 ? live : lastKnown
    }

    /// Hauteur libérée par un clavier, lue sur sa trame de FIN.
    ///
    /// `nil` quand la trame n'est pas une mesure : rectangle dégénéré, ou
    /// clavier qui ne touche pas le bas de la fenêtre (flottant, détaché) — il
    /// ne libère alors aucune hauteur que le panneau pourrait reprendre. `0`
    /// quand le clavier est sous la fenêtre (masqué).
    static func keyboardHeight(endFrame: CGRect, windowHeight: CGFloat) -> CGFloat? {
        guard endFrame.width > 0, endFrame.height > 0 else { return nil }
        guard endFrame.minY < windowHeight else { return 0 }
        guard endFrame.maxY >= windowHeight - 1 else { return nil }
        return min(endFrame.height, windowHeight - endFrame.minY)
    }

    /// La place que le clavier laisse VRAIMENT sous la barre : l'écart entre
    /// son bas et celui de la fenêtre, sa marge propre ôtée. La trame du
    /// clavier la dépasse de quelques points (11 pt mesurés sur iPhone 17 Pro) ;
    /// le panneau qui reprenait la trame reposait le champ plus haut.
    static func dockedKeyboardHeight(windowHeight: CGFloat, barMaxY: CGFloat, ownBottomPadding: CGFloat) -> CGFloat? {
        let gap = (windowHeight - barMaxY - ownBottomPadding).rounded()
        return gap > 0 ? gap : nil
    }

    /// L'écart mesuré n'est le clavier que s'il en est proche : un hôte qui
    /// pose la barre lui-même (lecteur de story, feuille) mesure autre chose.
    static let dockedTolerance: CGFloat = 48

    /// La hauteur que la compacte reprend : l'écart mesuré quand il est le
    /// clavier, la trame sinon.
    static func restingKeyboard(docked: CGFloat?, frame: CGFloat) -> CGFloat {
        guard let docked, abs(docked - frame) <= dockedTolerance else { return frame }
        return docked
    }

    /// Hauteur qui SOULÈVE ce qui est posé sur le clavier (#10544).
    ///
    /// Une trame dégénérée n'annonce rien : la hauteur en cours est gardée —
    /// la lire comme « plus de clavier » reposait le composeur sous un clavier
    /// encore levé. Un clavier flottant ou sous la fenêtre ne soulève rien.
    static func liftHeight(endFrame: CGRect, windowHeight: CGFloat, current: CGFloat) -> CGFloat {
        guard endFrame.width > 0, endFrame.height > 0 else { return current }
        return keyboardHeight(endFrame: endFrame, windowHeight: windowHeight) ?? 0
    }

    /// Plafond du panneau pour une fenêtre donnée.
    static func ceiling(windowHeight: CGFloat, safeAreaTop: CGFloat, safeAreaBottom: CGFloat) -> CGFloat {
        let usable = windowHeight - safeAreaTop - safeAreaBottom - composerChromeReserve
        return max(0, min(windowHeight * maxWindowRatio, usable))
    }

    /// Hauteur au repos : la dernière hauteur de clavier, jamais sous le
    /// plancher de contenu du panneau, jamais au-dessus du plafond — le
    /// plafond l'emporte sur le plancher, un panneau qui masque le composeur
    /// n'étant pas un panneau.
    static func restingHeight(
        lastKeyboardHeight: CGFloat,
        contentFloor: CGFloat,
        windowHeight: CGFloat,
        safeAreaTop: CGFloat,
        safeAreaBottom: CGFloat
    ) -> CGFloat {
        let ceiling = ceiling(windowHeight: windowHeight, safeAreaTop: safeAreaTop, safeAreaBottom: safeAreaBottom)
        return min(max(lastKeyboardHeight, contentFloor), ceiling)
    }
}
