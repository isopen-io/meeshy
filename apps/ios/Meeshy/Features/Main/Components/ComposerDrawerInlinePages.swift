import SwiftUI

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
