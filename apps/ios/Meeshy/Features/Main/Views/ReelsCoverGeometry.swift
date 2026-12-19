import SwiftUI
import MeeshyUI

/// **Le lecteur de réels couvre l'écran ENTIER, bandeaux compris** (#24944).
///
/// La racine pose la pilule d'appel, le mini-lecteur audio et la bannière du
/// joueur dans une pile qui COMPRIME le contenu (`CallPresentationLayer`) : le
/// lecteur de réels, monté dans ce contenu, commençait sous eux, et son cadre
/// changeait de hauteur quand l'un d'eux entrait ou sortait. Le lecteur
/// remonte donc jusqu'au bord haut de la fenêtre — un réel est immersif, aucun
/// bandeau ne le coupe —, et son chrome lit alors les marges sûres de la
/// FENÊTRE, puisque l'îlot dynamique est de nouveau au-dessus de lui.
nonisolated enum ReelsCoverGeometry {

    /// De combien le lecteur remonte : la distance entre le haut de son cadre
    /// et le haut de la fenêtre. Zéro quand rien n'est posé au-dessus de lui.
    static func lift(globalMinY: CGFloat) -> CGFloat {
        max(0, globalMinY)
    }

    /// Le cadre que le lecteur couvre une fois remonté, en coordonnées de la fenêtre.
    static func coverFrame(globalFrame: CGRect) -> CGRect {
        let lift = lift(globalMinY: globalFrame.minY)
        return CGRect(x: globalFrame.minX, y: globalFrame.minY - lift,
                      width: globalFrame.width, height: globalFrame.height + lift)
    }

    /// Les marges que le chrome du réel respecte. Remonté, le lecteur passe
    /// sous l'îlot : sa marge haute est celle de la fenêtre, jamais le zéro
    /// mesuré sous un bandeau.
    static func chromeInsets(measured: EdgeInsets, windowTop: CGFloat, lift: CGFloat) -> EdgeInsets {
        guard lift > 0 else { return measured }
        return EdgeInsets(top: max(measured.top, windowTop), leading: measured.leading,
                          bottom: measured.bottom, trailing: measured.trailing)
    }
}

/// **Le chrome d'une page de réel se pose dans la zone sûre, jamais à une
/// distance codée** (#24944).
nonisolated enum ReelChromeInsets {

    /// L'écart minimal au bord bas quand l'appareil n'a pas d'indicateur
    /// d'accueil (iPhone SE).
    static let minimumBottom: CGFloat = 16

    /// L'air laissé au-dessus de l'indicateur d'accueil.
    static let homeIndicatorClearance: CGFloat = 10

    /// Le bas du chrome (auteur, légende, drapeaux, progression, rail) :
    /// au-dessus de l'indicateur d'accueil, 44 pt sur un iPhone à îlot.
    static func bottom(safeAreaBottom: CGFloat) -> CGFloat {
        max(safeAreaBottom + homeIndicatorClearance, minimumBottom)
    }

    /// Le haut de la barre « retour · ⋯ » : sous l'îlot. La marge mesurée
    /// fluctue quand la barre d'état se masque, d'où un plancher.
    static let topBarFloor: CGFloat = 50

    static func topBar(safeAreaTop: CGFloat) -> CGFloat {
        max(safeAreaTop, topBarFloor)
    }

    /// Les points d'un réel à plusieurs médias : SOUS la barre du haut,
    /// jamais sur la barre d'état.
    static func galleryDotsTop(safeAreaTop: CGFloat) -> CGFloat {
        topBar(safeAreaTop: safeAreaTop) + FullscreenChromeMetrics.topInset + FullscreenChromeMetrics.tapTarget + MeeshySpacing.sm
    }
}
