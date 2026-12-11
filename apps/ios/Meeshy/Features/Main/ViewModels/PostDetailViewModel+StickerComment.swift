import Foundation
import MeeshySDK

/// **Le commentaire STICKER du détail d'un post** (#23147, forme G4b) — à part de l'envoi texte et média
/// (`PostDetailViewModel+CommentSend.swift`) : il ne porte ni texte, ni pièce, ni lieu, ni citation, seulement la
/// référence que la passerelle prouve (`admitCommentSticker`).
@MainActor
extension PostDetailViewModel {

    /// **Un sticker choisi par sa RÉFÉRENCE part en commentaire à lui seul** (#23147, G4b) : ni texte, ni pièce,
    /// ni lieu, ni citation — la passerelle le prouve et compose le texte. La ligne optimiste le dessine aussitôt
    /// par sa référence ; la file durable le porte et le rejoue sous le même cmid ; un refus définitif la retire.
    /// Une réponse armée l'accueille, à plat comme une réponse texte. `author` : le compte qui écrit, dit par l'hôte.
    @discardableResult
    func sendStickerComment(_ reference: StickerReference, originalLanguage: String?, author: MeeshyUser?) async -> Bool {
        guard let post else { return false }
        let parentId = replyingTo.map { $0.parentId ?? $0.id }
        replyingTo = nil
        let cmid = ClientMutationId.generate()
        // Comme `sendReply` : une réponse déplie son fil, et le retour arrière le replie s'il était fermé.
        let wasExpanded = parentId.map { expandedThreads.contains($0) } ?? true
        var row = FeedComment.optimistic(id: cmid, by: author, content: "", parentId: parentId,
                                         effectFlags: nil, originalLanguage: originalLanguage)
        row.stickerRef = reference
        commentThreadModel.insertOptimistic(row)
        self.post?.commentCount = (self.post?.commentCount ?? 0) + 1
        let payload = CreateCommentPayload(
            clientMutationId: cmid, postId: post.id, parentCommentId: parentId, content: "",
            originalLanguage: originalLanguage, authorId: author?.id, sticker: .byReference(reference)
        )
        do {
            try await offlineQueue.enqueueComment(payload, ownerId: CommentPublisher.currentAccountId())
            observeOutcome(cmid: cmid, rollback: { [weak self] in
                self?.withdrawStickerComment(cmid, parentId: parentId, wasExpanded: wasExpanded)
            }, toast: String(localized: "feed.comment.sendError", defaultValue: "Impossible d'envoyer le commentaire", bundle: .main))
            return true
        } catch {
            withdrawStickerComment(cmid, parentId: parentId, wasExpanded: wasExpanded)
            showSendError()
            return false
        }
    }

    /// Le retour arrière de `sendReply`, ligne et fil : la ligne optimiste part (et le total avec elle), le fil
    /// d'une réponse se replie s'il était fermé avant l'envoi.
    private func withdrawStickerComment(_ cmid: String, parentId: String?, wasExpanded: Bool) {
        withdrawOptimisticComment(cmid, parentId: parentId)
        if let parentId, !wasExpanded { expandedThreads.remove(parentId) }
    }
}
