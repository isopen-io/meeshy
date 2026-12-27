import Foundation
import MeeshyUI

/// **Le verbe du panneau d'ajout** (#22700) : le geste qui valide, dans les
/// deux montages du composant unique.
///
/// - **Sous la barre**, le panneau prend la place du clavier : la touche
///   Retour n'est plus là (ni pour le clavier matériel d'un iPad, le champ
///   n'ayant plus le focus, ni pour VoiceOver). La barre montre alors son ↑
///   (retour porteur 26, planche `Panneau.png`) : c'est l'UNIQUE envoi. Le
///   panneau ne porte « Envoyer (n) » / « Enregistrer » que si la barre n'en
///   montre aucun — deux boutons pour la même action, jamais.
/// - **En feuille**, le verbe dit ce que devient la sélection, selon la
///   destination de la graine : « Poser (n) » sur une scène ou une
///   publication, « Ajouter (n) » ailleurs. Rien de choisi : pas de verbe.
nonisolated enum ComposerAddPanelVerbLaw {

    enum Action: Equatable, Sendable {
        case send(count: Int)
        case save
        case pose(count: Int)
        case attach(count: Int)
    }

    /// Sous la barre : `pending` compte les pièces de la zone (celles de la
    /// barre et celles de l'hôte), `hasText` le texte du champ.
    /// `currentPage` : la page que montre le panneau. Une page qui porte son
    /// propre envoi (le Sondage) éteint le verbe du panneau : deux « Envoyer »
    /// à l'écran feraient deux choses, et celui du panneau refermerait la page
    /// en emportant son brouillon.
    /// `barSends` : la barre montre son propre envoi (↑ ou enregistrement).
    static func embedded(pending: Int, hasText: Bool, isEditing: Bool, currentPage: ComposerDrawerTab? = nil,
                         barSends: Bool = false) -> Action? {
        if barSends { return nil }
        if let currentPage, pageSendsItself(currentPage) { return nil }
        if isEditing { return hasText ? .save : nil }
        guard pending > 0 || hasText else { return nil }
        return .send(count: pending)
    }

    static func pageSendsItself(_ page: ComposerDrawerTab) -> Bool {
        page == .poll
    }

    /// En feuille : `picked` compte la sélection en cours.
    static func sheet(destination: ComposerAddPanelSeed.Destination, picked: Int) -> Action? {
        guard picked > 0 else { return nil }
        switch destination {
        case .scene, .publication: return .pose(count: picked)
        case .conversation, .comment: return .attach(count: picked)
        }
    }

    /// Ce qui se tient à côté du verbe d'une feuille (G5, #22960) : « Kernel » sur
    /// les médias choisis, absent sans Kernel ou sans rien de choisi.
    static func sheetCompanion(picked: Int, offersKernel: Bool) -> RecentMediaSelectionOption? {
        picked > 0 && offersKernel ? .kernel : nil
    }
}

extension ComposerAddPanelVerbLaw.Action {
    /// Le mot du bouton, dans la langue de l'app.
    var title: String {
        switch self {
        case .send(let count) where count > 0:
            return String(localized: "composer.addPanel.verb.send", defaultValue: "Envoyer (\(count))", bundle: .main)
        case .send:
            return String(localized: "common.send", defaultValue: "Envoyer", bundle: .main)
        case .save:
            return String(localized: "composer.edit.save", defaultValue: "Enregistrer", bundle: .main)
        case .pose(let count):
            return String(localized: "composer.addPanel.verb.pose", defaultValue: "Poser (\(count))", bundle: .main)
        case .attach(let count):
            return String(localized: "composer.recent.addSelected", defaultValue: "Ajouter (\(count))", bundle: .main)
        }
    }
}

extension ComposerDrawerSelection {
    /// La page que montre le panneau quand l'hôte sert des vues en ligne ; `nil` sinon (des portes, aucun envoi propre).
    func inlinePage(offer: ComposerAttachmentOffer, servesInline: Bool) -> ComposerDrawerTab? {
        guard servesInline else { return nil }
        return MeeshyAddPanelRule.current(chosen: tab, order: ComposerDrawerTabs.tabs(offer: offer, asking: ComposerDrawerTabs.asked(tab)))
    }
}
