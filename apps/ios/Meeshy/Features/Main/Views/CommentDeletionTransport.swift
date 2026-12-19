import Foundation
import MeeshySDK

/// Le transport d'une suppression de commentaire : l'appel REST d'abord,
/// **puis la file durable quand il échoue** (#24930). Ne touche à aucun état
/// de l'écran : l'appelant applique son optimiste avant l'appel et ne le rend
/// que si rien n'a été ni livré ni gardé.
///
/// Même forme que `CommentHeartTransport` (#24817), un cran plus bas dans le
/// même écran : là c'était la RÉACTION d'un commentaire, ici sa SUPPRESSION.
/// `OutboxKind.deleteComment`, son payload et `dispatchDeleteComment`
/// existaient — et aucun site de production ne l'enfilait, donc réseau coupé
/// le geste était PERDU : l'auteur avait supprimé son commentaire, l'optimiste
/// était rendu sous son doigt, et rien ne partirait jamais.
enum CommentDeletionTransport {

    /// `true` quand la suppression est LIVRÉE ou GARDÉE : la passerelle l'a
    /// acceptée, ou la file durable a accepté la ligne. `false` seulement
    /// quand les deux ont échoué — l'appelant rend alors son optimiste.
    ///
    /// Le retrait REST est fourni par l'appelant (`remove`) plutôt que résolu
    /// ici : les trois sites n'ont pas le même service — `PostDetailViewModel`
    /// reçoit le sien par injection (`postService`), les deux autres passent
    /// par `PostService.shared`. Un transport qui choisirait à leur place
    /// retirerait au ViewModel la couture par laquelle il se teste.
    ///
    /// - Parameter reason: le motif d'un retrait par la MODÉRATION, `nil`
    ///   quand l'auteur retire son propre commentaire. Il voyage jusque dans
    ///   la charge durable : sans lui, un rejeu de modération se ferait
    ///   refuser (`400 MODERATION_REASON_REQUIRED`) et le retrait serait perdu
    ///   une seconde fois (cf. `DeleteCommentPayload`).
    @MainActor
    static func deliver(
        commentId: String,
        postId: String,
        reason: String?,
        remove: () async throws -> Void
    ) async -> Bool {
        do {
            try await remove()
            return true
        } catch {
            return await enqueue(commentId: commentId, postId: postId, reason: reason)
        }
    }

    /// Le refus de la FILE elle-même — ni livré, ni gardé. C'est le seul cas
    /// où un appelant rend son optimiste.
    struct Refused: Error {}

    /// La même livraison, pour un appelant qui conclut sur une erreur plutôt
    /// que sur un booléen (`StoryCommentThreadWriter.commit`, qui rend le
    /// fil tel quel et dit pourquoi). L'erreur est NOMMÉE ici : un appelant
    /// qui devrait en inventer une pour exprimer « la file a refusé »
    /// écrirait la moitié du contrat de ce transport chez lui.
    @MainActor
    static func deliverOrThrow(
        commentId: String,
        postId: String,
        reason: String?,
        remove: () async throws -> Void
    ) async throws {
        let delivered = await deliver(commentId: commentId, postId: postId, reason: reason, remove: remove)
        guard delivered else { throw Refused() }
    }

    /// **Hors ligne : le geste ENTRE dans la file au lieu d'être perdu.**
    ///
    /// L'ancre de la ligne est le `postId` : `dispatchDeleteComment` le relit
    /// dans `OutboxRecord.conversationId` pour composer l'adresse, le payload
    /// partagé avec la clé de déduplication de la passerelle (`MutationLog`)
    /// ne portant que le `commentId`.
    @MainActor
    private static func enqueue(commentId: String, postId: String, reason: String?) async -> Bool {
        let payload = DeleteCommentPayload(
            clientMutationId: ClientMutationId.generate(),
            commentId: commentId,
            reason: reason
        )
        return (try? await OfflineQueue.shared.enqueue(.deleteComment, payload: payload,
                                                      conversationId: postId)) != nil
    }
}
