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

    /// La hauteur sous le doigt : entre une rangée de vignettes et la grande détente.
    func height(from detent: ComposerPanelDetent, in detents: ComposerPanelDetents) -> CGFloat {
        let floor = min(ComposerPanelHandleLaw.minimumHeight, detents.compact)
        return min(max(detents.height(detent) - translation, floor), detents.height(.large))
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

/// **Clavier → panneau sans saut** (recette 1, critère panneau-geste). Le
/// clavier part sur SA courbe ; le panneau qui arrive dans un ressort du kit
/// grandissait sur une autre, et la barre plongeait d'environ 200 pt entre les
/// deux. Clavier levé, le panneau PREND sa place d'un coup, dans la passe où le
/// clavier s'en va : la barre ne bouge pas, le clavier glisse et le découvre.
/// Sans clavier, il monte dans le ressort du kit.
nonisolated enum ComposerPanelArrival: Equatable, Sendable {
    case ridesKeyboard
    case rises

    static func resolve(keyboardShown: Bool) -> Self {
        keyboardShown ? .ridesKeyboard : .rises
    }

    var animatesLayout: Bool { self == .rises }

    /// Panneau ouvert, il TIENT la place du clavier : la barre ignore la marge du clavier, qui glisse sur le
    /// panneau en montant comme en descendant. Un champ du panneau qui tape rend la marge au clavier (#22866).
    static func holdsKeyboardSpace(open: Bool, fieldFocused: Bool) -> Bool {
        open && !fieldFocused
    }

    /// La valeur que suit l'animation implicite de la barre : figée quand le panneau prend la place du clavier.
    static func motionKey(open: Bool, arrival: Self) -> Bool {
        open && arrival.animatesLayout
    }
}

/// **Panneau → clavier sans saut** : le clavier monte SUR le panneau (la barre
/// ignore sa marge tant que le panneau tient la place, `holdsKeyboardSpace`),
/// et le panneau ne part qu'une fois le clavier POSÉ (`keyboardDidShow`), d'un
/// coup : le clavier couvre alors exactement sa hauteur, la barre ne bouge pas.
/// Retiré avant, la barre tombait au bas de l'écran puis remontait. Sans clavier
/// qui monte (clavier physique), le délai de secours le retire quand même.
nonisolated struct ComposerPanelKeyboardReturn: Equatable, Sendable {
    static let wait: Duration = .milliseconds(900)

    private(set) var awaiting = false

    mutating func request() { awaiting = true }

    /// Vrai une seule fois : le panneau part maintenant.
    mutating func keyboardArrived() -> Bool { settle() }

    /// Vrai si aucun clavier n'est arrivé pendant `wait`.
    mutating func timedOut() -> Bool { settle() }

    private mutating func settle() -> Bool {
        defer { awaiting = false }
        return awaiting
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
