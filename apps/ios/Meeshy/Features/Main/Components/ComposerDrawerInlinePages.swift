import SwiftUI
import Contacts
import MeeshyUI

/// **Les vues EN LIGNE d'un onglet du panneau d'ajout** (#22694) : l'hôte de
/// la barre sert, pour un onglet, la vue qui s'y montre — le sondage à
/// composer, la carte de position, les contacts, l'espace Meeshy — au lieu
/// d'une porte qui ouvre une feuille modale.
///
/// La barre ne sait pas construire ces vues (elles portent le pipeline de
/// l'hôte : brouillon, lieu en attente, carte de contact) ; elle les monte,
/// leur remet sa fermeture par `meeshySheetClose` et garde la porte pour
/// l'onglet qu'un hôte ne sert pas encore en ligne. L'hôte les pose par
/// l'ENVIRONNEMENT, comme la caméra des commentaires : l'appel de la barre
/// ne change pas.
struct ComposerDrawerInlinePages {
    let page: (ComposerDrawerTab) -> AnyView?
    /// Ce que devient une carte de contact : la section Contacts de Récents
    /// la rejoint sans repasser par l'onglet (#22446). `nil`, pas de section.
    var onContact: ((CNContact) -> Void)?

    /// Les onglets que la conversation sert EN LIGNE. Sondage et Position
    /// gardent leur porte tant que le panneau ne cède pas au clavier que lèvent
    /// leurs champs : en ligne, le clavier montait par-dessus le panneau et la
    /// question ou la recherche d'un lieu ne se tapaient plus (#22694, #22785).
    nonisolated static let conversationTabs: Set<ComposerDrawerTab> = [.contact, .meeshy]
}

/// Ce que montre la page d'un onglet : son propre contenu (Récents, Stickers,
/// Emoji ; la Galerie quand elle porte la grille des médias, Récents étant en
/// sections, #22446 ; les Fichiers quand l'hôte les reçoit, #22447), la vue que l'hôte sert en ligne, ou à défaut sa porte (#22694).
nonisolated enum ComposerDrawerPageRoute: Equatable, Sendable {
    case content
    case inline
    case door

    static func route(_ tab: ComposerDrawerTab, servedInline: Bool, galleryIsGrid: Bool = false,
                      filesServed: Bool = false) -> Self {
        switch tab {
        case .recents, .stickers, .emoji: return .content
        case .gallery where galleryIsGrid: return .content
        case .files where filesServed: return .content
        case .gallery, .files, .poll, .location, .contact, .meeshy: return servedInline ? .inline : .door
        }
    }
}

private struct ComposerDrawerInlinePagesKey: EnvironmentKey {
    static let defaultValue: ComposerDrawerInlinePages? = nil
}

extension EnvironmentValues {
    var composerDrawerPages: ComposerDrawerInlinePages? {
        get { self[ComposerDrawerInlinePagesKey.self] }
        set { self[ComposerDrawerInlinePagesKey.self] = newValue }
    }
}

/// La page d'un onglet que l'hôte peut servir en ligne : la vue en ligne,
/// fermée vers le panneau et jamais vers l'écran, à défaut la porte (#22694).
struct ComposerDrawerRoutedPage: View {
    let tab: ComposerDrawerTab
    let inline: AnyView?
    let tint: Color
    let onClosePanel: () -> Void
    let onDoor: () -> Void

    var body: some View {
        switch ComposerDrawerPageRoute.route(tab, servedInline: inline != nil) {
        case .inline:
            inline.environment(\.meeshySheetClose, onClosePanel)
                .environment(\.composerPanelTint, tint)
        case .door:
            if let verb = tab.doorAction {
                ComposerDrawerDoorPage(tab: tab, verb: verb, tint: tint, onOpen: onDoor)
            }
        case .content:
            EmptyView()
        }
    }
}
