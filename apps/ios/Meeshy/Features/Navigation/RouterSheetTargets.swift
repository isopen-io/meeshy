import Foundation
import MeeshySDK

/// Le détail d'un post, présenté en FEUILLE (#16676).
///
/// Directive porteur : « la vue détail doit s'afficher en feuille et non
/// plus ouvrir une vue à part ». `.postDetail` reste la route
/// que TOUS les appelants poussent — fil, recherche, notification, lien
/// profond, repost, réel, profil — et c'est le routeur qui la transforme en
/// feuille : aucune porte n'a à le savoir, aucune ne peut l'oublier.
struct PostDetailSheetTarget: Identifiable, Equatable {
    let postId: String
    let initialPost: FeedPost?
    let showComments: Bool
    let commentId: String?
    let parentCommentId: String?

    /// Un autre commentaire visé, c'est une autre feuille : l'identité porte
    /// la cible entière, pour que la feuille se rouvre sur elle.
    var id: String {
        [postId, commentId ?? "", parentCommentId ?? "", showComments ? "comments" : ""].joined(separator: "|")
    }

    init?(_ route: Route) {
        guard case .postDetail(let postId, let initialPost, let showComments, let commentId, let parentCommentId) = route else {
            return nil
        }
        self.postId = postId
        self.initialPost = initialPost
        self.showComments = showComments
        self.commentId = commentId
        self.parentCommentId = parentCommentId
    }
}

/// Une ouverture de conversation que le verrou PIN retient (#11386).
///
/// Elle garde l'ouverture ENTIÈRE — cible du saut, transition, colonne iPad —
/// pour la rejouer telle quelle quand le PIN est donné, et rien n'en est armé
/// avant : un surlignage posé avant le PIN survivrait à un PIN abandonné.
struct LockedConversationOpening: Identifiable {
    let conversation: Conversation
    let open: @MainActor () -> Void

    var id: String { conversation.id }
}

/// Ce que l'appelant avait armé sur le routeur pour une conversation qu'un code retient (#26802) : réponse à une story,
/// sélecteur de fichiers, porte du composeur, message visé. Mis de côté tant que le code se demande, il part avec elle, ou
/// s'oublie avec elle : rien ne s'applique à la prochaine conversation ouverte.
struct WithheldConversationIntent {
    var reply: ReplyContext?
    var filePicker: ProfileFilePickerRequest?
    var composerDoor: ConversationComposerDoorRequest?
    var highlight: (messageId: String, conversationId: String?)?
}

/// Une porte du composeur qu'une conversation ouvre en arrivant : la caméra, le plateau des pièces
/// jointes, ou le clavier. Les boutons d'une ligne d'ami la demandent (caméra au toucher, plateau à l'appui long).
nonisolated enum ConversationComposerDoor: String, Equatable, Sendable {
    case camera
    case attachments
    case keyboard
}

/// La porte demandée, et la conversation à laquelle elle s'applique : une autre conversation ouverte
/// entre-temps ne la ramasse pas.
nonisolated struct ConversationComposerDoorRequest: Equatable, Sendable {
    let conversationId: String
    let door: ConversationComposerDoor
}
