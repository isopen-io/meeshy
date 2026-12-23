import CoreGraphics
import Foundation

/// Seuils et plancher de la poignée du panneau d'ajout. `nonisolated` : la cible infère `@MainActor` par défaut.
nonisolated enum ComposerPanelHandleLaw {
    /// 44 pt : au-delà du bruit d'un tap, et c'est la cible tactile minimale des
    /// HIG — une distance que la main connaît déjà.
    static let closeThreshold: CGFloat = 44
    /// Le plancher du panneau qui cède à son hôte (`ComposerPanelFrame`) : une rangée de vignettes.
    static let minimumHeight: CGFloat = 96
}

/// **La poignée suit le doigt, et le panneau reste où il s'arrête** (#21963, #26142) : 1 pour 1 pendant le geste,
/// sans palier, ressort ni élan au relâcher. Machine pure, comme `RecordingGestureTrack` pour le micro.
nonisolated struct ComposerPanelHandleTrack: Equatable, Sendable {
    /// La hauteur laissée par le doigt, tant que la détente dont elle tient lieu n'est pas changée d'ailleurs.
    private struct Rest: Equatable, Sendable {
        let height: CGFloat
        let band: ComposerPanelDetent
    }

    private(set) var translation: CGFloat = 0
    private var rest: Rest?

    var isDragging: Bool { translation != 0 }

    mutating func drag(_ translation: CGFloat) {
        self.translation = translation
    }

    /// La hauteur où le panneau repose : celle du doigt, sinon celle de sa détente.
    func restingHeight(for detent: ComposerPanelDetent, in detents: ComposerPanelDetents) -> CGFloat {
        guard let rest, rest.band == detent else { return detents.height(detent) }
        return min(rest.height, detents.ceiling)
    }

    /// La hauteur vivante. Sous le doigt, le panneau descend jusqu'à la poignée : rien ne le retient avant.
    func height(from detent: ComposerPanelDetent, in detents: ComposerPanelDetents) -> CGFloat {
        let resting = restingHeight(for: detent, in: detents)
        guard isDragging else { return resting }
        return min(max(resting - translation, ComposerPanelHandleLaw.closeThreshold), detents.ceiling)
    }

    /// Le relâcher garde la hauteur du doigt et rend la détente dont elle tient lieu ; `nil`, le panneau se ferme.
    mutating func release(from detent: ComposerPanelDetent, translation: CGFloat,
                          in detents: ComposerPanelDetents) -> ComposerPanelDetent? {
        self.translation = translation
        let outcome = detents.release(at: height(from: detent, in: detents))
        guard case .rest(let height) = outcome else { return nil }
        let band = detents.band(at: height)
        self.translation = 0
        rest = Rest(height: height, band: band)
        return band
    }

    /// Le système a repris le doigt : le panneau reprend sa hauteur d'avant le geste.
    mutating func interrupt() {
        translation = 0
    }

    /// Une hauteur posée sans doigt (ouverture, clavier, VoiceOver) efface celle du doigt.
    mutating func forget() {
        self = Self()
    }
}

/// **Panneau → clavier sans saut** (#22694). Le clavier a la hauteur de la
/// compacte : depuis la moyenne ou la grande, le panneau se replie d'abord sur
/// elle dans le ressort du kit, puis rend le clavier — la rangée du champ ne
/// saute pas de 467 ou 598 pt aux 336 du clavier.
nonisolated enum ComposerPanelKeyboardHandoff {
    /// Le temps du repli avant de rendre le clavier : nul depuis la compacte,
    /// la durée du ressort `.rise` sinon.
    static func foldDelay(folded: Bool, riseMilliseconds: Int) -> TimeInterval {
        folded ? 0 : TimeInterval(max(0, riseMilliseconds)) / 1000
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
