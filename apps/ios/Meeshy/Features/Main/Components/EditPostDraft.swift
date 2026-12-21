import SwiftUI
import MeeshySDK
import MeeshyUI

/// Result of an edit: the body plus the two structural fields the gateway lets
/// an author change. `language`/`type` are non-nil ONLY when actually changed,
/// so an unchanged edit never triggers a re-translation or a type switch.
struct EditPostDraft {
    let content: String
    /// Non-nil only when the source language changed → re-runs the Prisme
    /// translation pipeline server-side.
    let language: String?
    /// Non-nil only when the author switched between "POST" and "REEL".
    let type: String?
    /// Ids of attached media the author chose to remove. Empty when none.
    let removeMediaIds: [String]
    /// Non-nil UNIQUEMENT quand l'auteur a touché à la position : `.set` la
    /// remplace, `.remove` la retire. `nil` = inchangée (clé absente du PATCH).
    var location: PostLocationUpdate? = nil
    /// Non-nil UNIQUEMENT quand l'auteur a changé d'audience. Recopier la
    /// visibilité courante à chaque édition écraserait un resserrement fait
    /// entre-temps depuis une autre surface (le menu du lecteur, le web).
    var visibility: String? = nil
    /// Accompagne `visibility` quand celle-ci exige une liste nommée
    /// (EXCEPT/ONLY) ; vide dès que l'auteur quitte ces deux modes.
    var visibilityUserIds: [String]? = nil
    /// **Ce que la feuille a su RENDRE** — la déclaration qui gouverne le
    /// corps du PUT (`PostEditPayload.build`). Un champ absent d'ici est OMIS,
    /// et le serveur préserve alors ce qu'il tient : c'est la seule lecture
    /// juste pour une surface qui n'a jamais peint ce champ.
    ///
    /// Elle voyage AVEC le brouillon plutôt que d'être devinée en aval : un
    /// `nil` reçu par un ViewModel ne dit pas si le champ est INCHANGÉ ou
    /// JAMAIS AFFICHÉ, et seule la feuille connaît la différence.
    var known: Set<PostEditField> = EditPostDraft.documentFields
    /// Non-nil UNIQUEMENT quand l'auteur a changé l'AGENCEMENT d'un post à
    /// plusieurs scènes (#9178) : le canvas d'origine, seul `layout` réécrit.
    var storyEffects: StoryEffects? = nil
    /// Ce que la SCÈNE du compositeur ajoute à une modification (#15630) — les
    /// médias neufs rattachés, leurs textes, les références déclarées. Vide
    /// pour l'éditeur historique, qui ne les rend pas.
    var additions = PostEditAdditions()

    /// La projection de la modification sur le contrat du PUT — celle que
    /// chaque ViewModel construit, et que `PostEditPayload.build` filtre par
    /// `known`.
    var payload: PostEditDraft {
        additions.completing(PostEditDraft(content: content, visibility: visibility, visibilityUserIds: visibilityUserIds,
                                           originalLanguage: language, type: type, removeMediaIds: removeMediaIds,
                                           storyEffects: storyEffects, location: location))
    }

    /// Le plus large que cette feuille puisse déclarer. `save()` la RESSERRE
    /// selon ce qui a réellement été peint : le sélecteur de type n'existe pas
    /// sur un repost, la bande de médias n'existe pas sans média.
    ///
    /// Six champs du corps n'y figurent JAMAIS — `moodEmoji`, `storyEffects`,
    /// `mediaIds`, `mentions`, `allowSoundExtraction`, `mediaAlt` — parce que
    /// cette feuille ne les a jamais rendus. `storyEffects` n'y entre qu'au
    /// `save()`, et seulement quand l'agencement a changé (#9178). Les déclarer les rendrait
    /// écrasables par une surface qui ne les a jamais montrés à l'auteur.
    static let documentFields: Set<PostEditField> = [
        .content, .visibility, .visibilityUserIds, .originalLanguage,
        .type, .removeMediaIds, .location
    ]
}
