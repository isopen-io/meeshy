import CoreGraphics
import Foundation

/// Seuils et plancher de la poignée du panneau d'ajout. La DÉCISION du
/// relâcher appartient aux détentes (`ComposerPanelDetents.settle`, #22694) :
/// tirer vers le haut fait grandir le panneau de détente en détente, tirer
/// vers le bas le replie puis le referme. La photothèque complète ne s'ouvre
/// plus par la poignée, seulement par « Toute la photothèque » (#22694). `nonisolated` : la cible infère `@MainActor` par défaut.
nonisolated enum ComposerPanelHandleLaw {
    /// 44 pt : au-delà du bruit d'un tap, et c'est la cible tactile minimale des
    /// HIG — une distance que la main connaît déjà.
    static let closeThreshold: CGFloat = 44
    /// Le tiroir replié sous le doigt garde une rangée de vignettes : c'est
    /// aussi le plancher du panneau qui cède à son hôte (`ComposerPanelFrame`).
    static let minimumHeight: CGFloat = 96
}

/// **La poignée suit le doigt** (#21963, #22694) : pendant le geste, le panneau
/// grandit ou se replie sous le doigt, 1 pour 1, image par image ; au
/// relâcher, les détentes décident et le ressort du kit pose la hauteur.
/// Machine pure, comme `RecordingGestureTrack` pour le micro.
nonisolated struct ComposerPanelHandleTrack: Equatable, Sendable {
    private(set) var translation: CGFloat = 0

    mutating func drag(_ translation: CGFloat) {
        self.translation = translation
    }

    /// La hauteur sous le doigt : entre une rangée de vignettes et la plus haute que le doigt
    /// porte (`ComposerPanelDetents.reach`) — la grande, ou la fenêtre quand la galerie est offerte.
    func height(from detent: ComposerPanelDetent, in detents: ComposerPanelDetents) -> CGFloat {
        let floor = min(ComposerPanelHandleLaw.minimumHeight, detents.compact)
        return min(max(detents.height(detent) - translation, floor), detents.reach(from: detent))
    }

    /// Décide, puis rend la poignée à zéro : la détente choisie prend le relais.
    mutating func release(from detent: ComposerPanelDetent, translation: CGFloat, predicted: CGFloat,
                          in detents: ComposerPanelDetents) -> ComposerPanelSettle {
        self.translation = 0
        return detents.settle(from: detent, translation: translation, predicted: predicted)
    }

    /// Le système a repris le doigt : le panneau reprend sa détente.
    mutating func interrupt() {
        translation = 0
    }
}

/// **Panneau → clavier sans saut** (#22694). Le clavier a la hauteur de la
/// compacte : depuis la moyenne ou la grande, le panneau se replie d'abord sur
/// elle dans le ressort du kit, puis rend le clavier — la rangée du champ ne
/// saute pas de 467 ou 598 pt aux 336 du clavier.
nonisolated enum ComposerPanelKeyboardHandoff {
    /// Le temps du repli avant de rendre le clavier : nul depuis la compacte,
    /// la durée du ressort `.rise` sinon.
    static func foldDelay(from detent: ComposerPanelDetent, riseMilliseconds: Int) -> TimeInterval {
        detent == .compact ? 0 : TimeInterval(max(0, riseMilliseconds)) / 1000
    }
}

/// Passage de relais entre le panneau de pièces jointes et la photothèque
/// COMPLÈTE.
///
/// La photothèque complète est le picker SYSTÈME (`PHPickerViewController`,
/// hors-process) : sa présentation appartient à iOS, aucun
/// `matchedGeometryEffect` / `matchedTransitionSource` ne peut s'y accrocher —
/// un morph au sens strict est donc hors de portée. Ce que l'app maîtrise est
/// l'AMONT du geste, et c'est là que se jouait l'incohérence : la poignée tirée
/// vers le HAUT déclenchait `closeAttachMenu()`, donc le panneau retombait vers
/// le bas pendant que la feuille montait. Deux mouvements contraires sur un
/// seul geste.
///
/// Désormais le panneau s'étire vers le haut sur la même impulsion : son bord
/// haut monte, la barre de saisie et les vignettes montent avec lui, et la
/// feuille système prend le relais de ce mouvement au lieu de le contredire.
/// Le vide qui se creuse en bas du panneau est précisément ce que la feuille
/// recouvre en premier.
nonisolated enum ComposerLibraryHandoff {
    /// Délai entre le début de l'étirement et la présentation du picker.
    /// Identique au délai qu'observait la fermeture du tiroir avant d'ouvrir une
    /// feuille : le raccourci n'est pas devenu plus lent, son temps d'attente
    /// est simplement devenu visible.
    static let expandDelay: TimeInterval = 0.2

    /// Ce que le panneau gagne en hauteur pendant l'étirement. Assez pour que le
    /// mouvement se lise, pas au point de reflower toute la conversation : la
    /// hauteur du panneau varie DÉJÀ de 260 à 460 pt selon l'hôte, l'étirement
    /// reste dans cette enveloppe connue.
    static let expandLift: CGFloat = 140

    /// Plafond de l'étirement, en fraction de la hauteur de fenêtre — sur un
    /// écran court (iPhone en paysage) `expandLift` remplirait tout l'écran.
    static let maxHeightRatio: CGFloat = 0.72

    /// Hauteur cible du panneau étiré.
    ///
    /// Bornée par `resting` au plancher : sur un écran très court le plafond
    /// peut tomber SOUS la hauteur au repos, et l'étirement ne doit jamais se
    /// retourner en rétrécissement (le geste se sentirait à l'envers).
    static func expandedHeight(resting: CGFloat, windowHeight: CGFloat) -> CGFloat {
        let ceiling = windowHeight * maxHeightRatio
        return max(resting, min(resting + expandLift, ceiling))
    }
}
