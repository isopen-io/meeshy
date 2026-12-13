import SwiftUI
import MeeshySDK
import MeeshyUI

/// Les règles du mood, **PURES** — éprouvables sans monter une vue.
///
/// Elles sont extraites de `StatusComposerView` plutôt que réécrites : chaque
/// membre porte l'ancre du geste dont il vient, et le lot 4.8 confrontera cette
/// liste bloc par bloc avant d'autoriser un retrait. Une règle réécrite « à
/// l'identique » de mémoire est le premier pas d'une divergence.
///
/// `nonisolated`, comme tout ce dossier : une règle ne s'exécute pas, elle se
/// LIT — depuis n'importe où, y compris hors du main actor.
nonisolated enum ComposerMoodPolicy {

    /// Le plafond DUR de la saisie. `StatusComposerView` le tenait par
    /// TRONCATURE, pas par refus de frappe : coller 300 caractères garde les
    /// 122 premiers au lieu de ne rien écrire.
    ///
    /// **Divergence CONSIGNÉE, non refermée ici** : le web plafonne à 140
    /// (`StatusComposer.tsx`, `MAX_CONTENT_LENGTH`). Trancher appartient au lot
    /// du contrat partagé, pas à un portage d'écran — et porter 140 ici sans
    /// bouger le serveur ni le web aurait fabriqué une troisième valeur.
    static let contentLimit = 122

    /// Le cran où le compteur passe en alerte. Il n'est PAS dérivé des 80 % que
    /// `CharacterCountLabel.resolvedThreshold` applique par défaut (ce qui
    /// donnerait 98) : 101 est la valeur que l'écran historique posait en
    /// toutes lettres, et la reprendre est le seul moyen que le compteur
    /// change de couleur au même caractère qu'avant.
    static let warningThreshold = 101

    /// Ne coupe QUE ce qui dépasse. Exactement `contentLimit` caractères passe
    /// intact — un `>=` ici aurait rogné la dernière frappe légitime.
    ///
    /// Compte en `Character` (grappes de graphèmes), comme le faisait
    /// `String.prefix` à l'origine : un emoji drapeau ou une famille comptent
    /// pour UN, ce qui est ce que l'auteur voit.
    static func truncate(_ text: String) -> String {
        guard text.count > contentLimit else { return text }
        return String(text.prefix(contentLimit))
    }

    /// **Un mood SANS emoji ne part pas.** C'est la seule règle de publication
    /// du format, et elle était écrite DEUX fois dans l'écran historique — le
    /// `guard let emoji` de l'action et le `.disabled(selectedEmoji == nil …)`
    /// du bouton. Une seule ici, lue par les deux.
    ///
    /// La chaîne VIDE est refusée en plus du `nil`, ce que l'original ne
    /// faisait pas : `StatusViewModel.moodOptions` ne peut pas en produire, et
    /// la règle est donc strictement plus stricte sans changer aucun geste
    /// atteignable. Dit ici parce qu'un jour une graine de repost pourra
    /// remplir cet emoji depuis le réseau.
    static func canPublish(emoji: String?, isPublishing: Bool) -> Bool {
        guard let emoji, !emoji.isEmpty else { return false }
        return !isPublishing
    }

    /// La BASCULE : retaper l'emoji déjà choisi le désélectionne. C'est ce qui
    /// permet de repartir d'un mood vierge sans fermer la feuille, et c'est
    /// aussi ce qui rend la grille cohérente avec le gate ci-dessus — se
    /// désélectionner REDÉSACTIVE la publication.
    static func toggling(_ tapped: String, current: String?) -> String? {
        current == tapped ? nil : tapped
    }

    /// **Loi 3 — on n'écrit que ce qu'on sait complet.** `nil` quand rien n'est
    /// déclaré, JAMAIS `[]` : un tableau vide est entendu par le serveur comme
    /// un EFFACEMENT des mentions, là où l'absence de clé le laisse relire les
    /// `@handle` du texte lui-même.
    ///
    /// Elle DÉLÈGUE le filtrage à `ComposerReferences.payload` au lieu de le
    /// réécrire : c'est lui qui écarte les INLINE, et deux filtres pour un même
    /// fait divergeraient au premier mode ajouté.
    ///
    /// **Son unique appelant est la FABRIQUE du brouillon**
    /// (`ComposerDocumentDraft.mood`, lot 4.5), et il le reste : la surface
    /// ci-dessous PRÉSENTE et ne publie pas. La brancher depuis la vue ouvrirait
    /// le second chemin de publication que la doctrine, C2 et le lot 7
    /// interdisent tous les trois, et
    /// `ComposerMoodSurfaceTests.test_laSurface_nOuvreAucunCheminDePublication`
    /// le retient — c'est pourquoi ce nom figure dans sa liste d'interdits.
    static func declared(_ references: [ComposerReference]) -> [PostMentionInput]? {
        let declared = ComposerReferences.payload(references)
        return declared.isEmpty ? nil : declared
    }
}
