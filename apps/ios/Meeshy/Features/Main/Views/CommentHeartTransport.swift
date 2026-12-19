import Foundation
import MeeshySDK

/// Le transport d'une réaction de commentaire : réaction socket (source unique),
/// repli REST quand le socket échoue, **puis la file durable quand les deux
/// échouent** (#24817). Ne touche à aucun état de la feuille : elle applique
/// l'optimiste avant l'appel et annule si rien n'a été livré.
enum CommentHeartTransport {

    /// `true` quand la réaction est PERSISTÉE ou GARDÉE : socket, repli REST,
    /// ou ligne acceptée par la file durable. `false` seulement quand les trois
    /// ont échoué — l'appelant annule alors son optimiste.
    ///
    /// **Les trois appelants gardent leur retour arrière**, et il ne sert plus
    /// qu'à ce dernier cas : la file REFUSE la ligne (`configure(pool:)` pas
    /// appelé, écriture GRDB en échec). Motif de `FeedViewModel.likePost`.
    static func deliver(wasLiked: Bool, commentId: String, postId: String,
                        emoji: String = StoryViewerView.heartEmoji,
                        queue: OfflineQueueing = OfflineQueue.shared) async -> Bool {
        do {
            // A6 — hard timeout: protects against a hung SocialSocketManager
            // leaving the heart button locked forever (commentId stuck in
            // heartInFlightIds because defer only fires on Task completion).
            try await withTaskTimeout(seconds: TaskTimeoutDefaults.socialReaction) {
                if wasLiked {
                    _ = try await SocialSocketManager.shared.removeCommentReaction(
                        commentId: commentId, postId: postId, emoji: emoji
                    )
                } else {
                    _ = try await SocialSocketManager.shared.addCommentReaction(
                        commentId: commentId, postId: postId, emoji: emoji
                    )
                }
            }
            return true
        } catch {
            // Fallback REST quand le socket échoue (timeout / déconnexion). Le endpoint
            // REST écrit la MÊME table `CommentReaction` (idempotent, likeCount synchronisé)
            // → le like persiste. Mutuellement exclusif avec le socket (déclenché SEULEMENT
            // dans ce catch) : ce n'est PAS la double-écriture retirée. Miroir de
            // `FeedView.togglePostHeart` (post). Rollback uniquement si le REST échoue aussi.
            //
            // #24722 — le repli sert les QUATRE réactions, plus le seul cœur. Le garde
            // `emoji == heartEmoji` qui vivait ici n'était pas une règle produit : il
            // constatait que `likeComment`/`unlikeComment` du SDK n'avaient aucun moyen
            // de nommer l'emoji, donc que la passerelle aurait écrit un cœur à la place
            // (défaut `'❤️'` de `LikeSchema`) ou retiré une réaction au hasard (`UnlikeSchema`,
            // sans défaut, retire la PLUS RÉCENTE). Les deux portent désormais l'emoji :
            // une réaction 🤣 faite socket coupée est écrite, et c'est bien un 🤣.
            do {
                if wasLiked {
                    try await PostService.shared.unlikeComment(postId: postId, commentId: commentId, emoji: emoji)
                } else {
                    try await PostService.shared.likeComment(postId: postId, commentId: commentId, emoji: emoji)
                }
                return true
            } catch {
                return await enqueue(wasLiked: wasLiked, commentId: commentId,
                                     postId: postId, emoji: emoji, queue: queue)
            }
        }
    }

    /// **Hors ligne complet : le geste ENTRE dans la file au lieu d'être
    /// perdu** (#24817).
    ///
    /// Les deux transports au-dessus exigent le réseau, et réseau coupé ils
    /// échouaient tous les deux : l'optimiste était annulé SOUS LE DOIGT, et
    /// la réaction n'existait nulle part. `OutboxKind.toggleLikeComment` était
    /// déclaré, son payload et son dispatcher aussi — **aucun site de
    /// production ne l'enfilait.** Un effet déclaré doit être MONTÉ
    /// (`apps/ios/CLAUDE.md`, règle 8 des effets de message).
    ///
    /// L'état VOULU voyage (`liked: !wasLiked`), jamais une bascule : rejouée
    /// après un redémarrage, la ligne ne peut que le poser.
    private static func enqueue(wasLiked: Bool, commentId: String, postId: String,
                                emoji: String, queue: OfflineQueueing) async -> Bool {
        let payload = ToggleLikeCommentPayload(
            clientMutationId: ClientMutationId.generate(),
            commentId: commentId,
            liked: !wasLiked,
            postId: postId,
            emoji: emoji
        )
        // L'ancre est le postId — la route en a besoin, et les lignes gravées
        // avant que le payload le porte ne l'avaient que là. La coalescence,
        // elle, se fait sur le (commentId, emoji) du payload : par l'ancre
        // seule, une réaction écraserait celle d'un AUTRE commentaire du même
        // post (`OutboxMutationRules.coalescingScope`).
        return (try? await queue.enqueue(.toggleLikeComment, payload: payload,
                                         conversationId: postId)) != nil
    }
}
