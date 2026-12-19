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
    /// acceptée, ou la file durable a accepté la ligne. `false` quand le geste
    /// n'existe nulle part — l'appelant rend alors son optimiste.
    ///
    /// Deux chemins mènent à `false`, et ils disent deux choses :
    /// le serveur a REFUSÉ terminalement (`403`, `400`, `409` — rien à rejouer,
    /// cf. `CommentDeletionRetry`), ou la FILE a refusé la ligne
    /// (`configure(pool:)` pas appelé, écriture GRDB en échec).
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
            // **Un refus TERMINAL ne s'enfile pas** (#25021). Enfiler un `403`
            // produirait le défaut que #24930 décrit dans sa propre leçon : un
            // geste qui réussit à l'écran et échoue en base, sans que personne
            // ne l'apprenne. L'appelant rend son optimiste, comme avant.
            guard CommentDeletionRetry.mayQueue(error) else { return false }
            return await enqueue(commentId: commentId, postId: postId, reason: reason)
        }
    }

    /// Ni livré, ni gardé : le serveur a refusé terminalement, ou la file a
    /// refusé la ligne. C'est le cas où un appelant rend son optimiste.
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

/// **Ce qu'un REJEU peut plausiblement résoudre** (#25021) — la porte d'entrée
/// de la file durable pour un retrait de commentaire.
///
/// `true` seulement pour une connectivité absente, un délai dépassé, ou un
/// serveur qui dit ne pas pouvoir répondre MAINTENANT (`5xx`, `408`, `429`).
/// Tout le reste — `403` d'un appelant non admis à modérer,
/// `400 MODERATION_REASON_REQUIRED`, `409`, une erreur inconnue — remonte à
/// l'appelant, qui rend son optimiste.
///
/// **FAIL-CLOSED : une erreur non reconnue ne s'enfile PAS**, et c'est l'inverse
/// de `PushDeliveryReceiptService.isRetryable`, qui rend `true` par défaut. Les
/// deux ne sont pas des jumelles : elles répondent à deux questions dont le coût
/// d'erreur est OPPOSÉ. Perdre un accusé de réception push coûte une métrique ;
/// avaler le refus d'un retrait affiche comme fait un retrait qui n'a pas eu
/// lieu. D'où un défaut optimiste là-bas, conservateur ici — ne pas les unifier
/// sans trancher cette asymétrie.
nonisolated enum CommentDeletionRetry {

    /// Les états de `URLError` qu'un rejeu peut résoudre : le réseau manque ou
    /// a lâché, pas la requête qui est mauvaise.
    private static let transientURLCodes: Set<URLError.Code> = [
        .notConnectedToInternet, .networkConnectionLost, .timedOut,
        .cannotConnectToHost, .cannotFindHost, .dnsLookupFailed,
        .dataNotAllowed, .internationalRoamingOff, .callIsActive,
    ]

    /// Les codes de statut qui disent « pas maintenant » plutôt que « non ».
    private static func statusMayQueue(_ statusCode: Int) -> Bool {
        statusCode >= 500 || statusCode == 408 || statusCode == 429
    }

    static func mayQueue(_ error: Error) -> Bool {
        switch error {
        case let MeeshyError.server(statusCode, _):
            return statusMayQueue(statusCode)
        case MeeshyError.forbidden:
            return false
        case let APIError.serverError(statusCode, _):
            return statusMayQueue(statusCode)
        case APIError.unauthorized:
            return false
        case let APIError.networkError(underlying):
            return mayQueue(underlying)
        case let urlError as URLError:
            return transientURLCodes.contains(urlError.code)
        default:
            return false
        }
    }
}
