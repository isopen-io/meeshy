import SwiftUI
import MeeshySDK
import MeeshyUI

/// Règles PURES de l'audience en édition — extraites de la vue pour être
/// jugées directement (`FeedViewModelTests`), et partagées mot pour mot avec
/// la loi du composer : `PostVisibility.requiresUserSelection`.
enum EditPostAudienceRule {
    /// La visibilité à envoyer. Deux garde-fous se croisent ici :
    ///
    /// - `touched == false` ⇒ toujours `nil`. Ouvrir puis fermer la sheet ne
    ///   doit RIEN dire sur l'audience, sinon un post dont la visibilité n'a
    ///   pas pu être hydratée (cache antérieur au champ) repartirait
    ///   silencieusement en « Public ».
    /// - une fois le sélecteur posé, un original INCONNU ne peut plus servir
    ///   de comparaison : le choix explicite fait foi, sinon choisir « Privé »
    ///   sur ce même post ne partirait jamais.
    static func draftVisibility(selected: PostVisibility, original: String?, touched: Bool) -> String? {
        guard touched else { return nil }
        guard let original, let originalMode = PostVisibility(rawValue: original.uppercased()) else {
            return selected.rawValue
        }
        return selected == originalMode ? nil : selected.rawValue
    }

    /// La liste nommée n'a de sens que sous EXCEPT/ONLY : quitter ces modes la
    /// vide explicitement plutôt que de laisser traîner des destinataires que
    /// plus rien ne gouverne.
    static func draftAudience(selected: PostVisibility, ids: [String]) -> [String] {
        selected.requiresUserSelection ? ids : []
    }

    /// EXCEPT sans exclus = privé fantôme ; ONLY sans inclus = invisible pour
    /// tous. Dans les deux cas l'enregistrement doit rester bloqué.
    static func isComplete(visibility: PostVisibility, audienceCount: Int) -> Bool {
        !visibility.requiresUserSelection || audienceCount > 0
    }
}
