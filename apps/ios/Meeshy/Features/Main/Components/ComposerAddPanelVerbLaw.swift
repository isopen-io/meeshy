import Foundation
import MeeshyUI

/// **Le verbe du panneau d'ajout** (#22700) : le geste qui valide la
/// sélection quand le panneau est présenté EN FEUILLE — il dit ce que devient
/// la sélection, selon la destination de la graine : « Poser (n) » sur une
/// scène ou une publication, « Ajouter (n) » ailleurs. Rien de choisi : pas de
/// verbe.
///
/// Sous la barre, le panneau ne porte pas d'envoi : quand il a pris la place
/// du clavier, le bouton d'envoi est à droite du champ (`ComposerTrailingSlot`,
/// #23001). Seule y reste la règle du Sondage, qui porte son propre envoi.
nonisolated enum ComposerAddPanelVerbLaw {

    enum Action: Equatable, Sendable {
        case pose(count: Int)
        case attach(count: Int)
    }

    /// Une page qui porte son propre envoi (le Sondage) : aucun autre
    /// « Envoyer » ne se pose tant qu'elle est montrée — deux « Envoyer » à
    /// l'écran feraient deux choses, et l'autre refermerait la page en
    /// emportant son brouillon.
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
}

extension ComposerAddPanelVerbLaw.Action {
    /// Le mot du bouton, dans la langue de l'app.
    var title: String {
        switch self {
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
        return MeeshyAddPanelRule.current(chosen: tab, order: ComposerDrawerTabs.tabs(offer: offer))
    }

    /// Le panneau ouvert montre une page qui porte son propre envoi : la rangée n'en pose pas un second (#23001).
    func showsPageSendingItself(isOpen: Bool, offer: ComposerAttachmentOffer, servesInline: Bool) -> Bool {
        guard isOpen, let page = inlinePage(offer: offer, servesInline: servesInline) else { return false }
        return ComposerAddPanelVerbLaw.pageSendsItself(page)
    }
}
