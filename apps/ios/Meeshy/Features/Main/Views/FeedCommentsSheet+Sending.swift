import SwiftUI
import Combine
import PhotosUI
import UniformTypeIdentifiers
import MeeshySDK
import MeeshyUI

extension CommentsSheetView {
    // MARK: - Reply targeting

    /// Amorce une réponse vers `target`. Une réponse à un commentaire RACINE se
    /// rattache à lui. Une réponse à une RÉPONSE (niveau 2) reste plate au niveau
    /// 2 (cf. `submitComment` : parentId = racine) ; pour que l'auteur ciblé soit
    /// notifié malgré ce reparentage, on préremplit une @mention — le backend
    /// déclenche `user_mentioned` sur le contenu du commentaire.
    func beginReply(to target: FeedComment) {
        replyingTo = target
        composerFocusTrigger = true
        // Retire d'abord la @mention auto-injectée pour une cible précédente (si on
        // change de cible sans envoyer) — sinon les mentions s'accumulent ou un
        // mauvais auteur est notifié. La mention auto est toujours préfixée.
        if let old = prefilledMention, composerText.hasPrefix(old) {
            composerText = String(composerText.dropFirst(old.count))
        }
        prefilledMention = nil
        guard target.parentId != nil,
              let username = target.authorUsername, !username.isEmpty else { return }
        let mention = "@\(username) "
        // Match exact en préfixe (pas un `contains` qui confondrait @bob et @bobby).
        if !composerText.hasPrefix(mention) {
            composerText = mention + composerText
        }
        prefilledMention = mention
    }

    // MARK: - Comment Send (optimistic, with single media)

    /// Poste un commentaire de façon optimiste, avec ses médias (image/vidéo/
    /// audio, `MAX_POST_MEDIA` au plus — le plafond du serveur, #9736) ET/OU un
    /// lieu partagé. Le texte suit le flux reconcile/rollback existant ; le
    /// média est uploadé via TUS (`uploadContext: "comment"` → PostMedia) puis
    /// lié via `addComment(attachmentIds:)` ; le lieu transite par
    /// `addComment(location:)` en ligne et par `CreateCommentPayload.location`
    /// hors-ligne (même contrat que `PostDetailViewModel.sendComment/sendReply/
    /// submitCommentWithMedia`). Les attachements file et la voix sans fichier
    /// restent ignorés (hors périmètre).
    /// Un commentaire média-seul ou lieu-seul (sans texte) est autorisé.
    func submitComment(text: String, attachments: [ComposerAttachment]) {
        if let editing = editingComment {
            submitCommentEdit(editing, text: text)
            return
        }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        // **La zone de la feuille fait foi**, pas la copie remise par la barre :
        // et la décision se prend AVANT de vider quoi que ce soit (#9743).
        let staged = commentAttachments
        switch CommentSendGate.decide(text: trimmed, zone: staged, hasPlace: commentPendingPlace != nil) {
        case .keepWhilePreparing(let loading):
            CommentSendTrace.log("envoi : \(loading) pièce(s) en préparation — rien ne part, composeur intact")
            HapticFeedback.warning()
            keepRefusedText(trimmed)
            return
        case .nothing:
            CommentSendTrace.log("envoi : rien à envoyer")
            return
        case .send:
            break
        }
        let media = CommentComposerStaging.pendingMedia(in: staged)
        commentAttachments = []
        // La SOURCE du champ se vide avec la barre : si l'envoi échoue, la
        // remettre la change, et la barre ré-affiche le texte (#9743).
        composerText = ""
        CommentSendTrace.log("envoi : texte=\(!trimmed.isEmpty), pièces=\(media.count)/\(staged.count)")
        let place = commentPendingPlace
        commentPendingPlace = nil

        // Réponse plate à 2 niveaux : répondre à une réponse rattache la nouvelle
        // réponse au MÊME parent racine (`replyingTo.parentId`) pour qu'elle reste
        // au niveau 2 ; répondre à une racine utilise son id. L'auteur ciblé est
        // notifié via la @mention préremplie par `beginReply`.
        let parentId = replyingTo?.parentId ?? replyingTo?.id
        let effects = commentEffects
        let blur = commentBlurEnabled
        replyingTo = nil
        commentEffects = .none
        commentBlurEnabled = false
        mentionController.clearDraft()

        let flags = effects.flags.rawValue | (blur ? MessageEffectFlags.blurred.rawValue : 0)
        let effectFlags = flags > 0 ? Int(flags) : nil

        // Optimistic: insert the comment (with its local media for instant inline
        // display) IMMEDIATELY — reply under its parent, else top-level — without
        // waiting for the network. The confirmed server row reconciles it (REST
        // response OR the `comment:added` socket event); a failure rolls it back.
        // La ligne optimiste est keyée par le cmid : envoyé au REST ET réutilisé
        // par le repli outbox, il fait dédoublonner le serveur (MutationLog) et
        // revient dans l'écho `comment:added` pour une réconciliation par id
        // exacte — le twin-match par contenu ne tenait pas quand le serveur
        // normalise le texte (sanitize).
        let tempId = ClientMutationId.generate()
        let lang = composerLanguage
        let me = AuthManager.shared.currentUser
        thread.insertOptimistic(.optimistic(
            id: tempId, by: me, content: trimmed, parentId: parentId,
            effectFlags: effectFlags, originalLanguage: lang, media: media.map(\.optimistic)))
        liveCommentCount = (liveCommentCount ?? post.commentCount) + 1

        // La charge est bâtie UNE fois, avec son auteur relevé ICI, avant toute
        // attente : l'envoi direct et la file portent la même, sous le même cmid.
        let payload = CreateCommentPayload(
            clientMutationId: tempId, postId: post.id,
            parentCommentId: parentId, content: trimmed,
            originalLanguage: lang, authorId: me?.id,
            location: place, effectFlags: effectFlags,
            mobileTranscription: media.first?.mobileTranscription
        )
        Task {
            switch await thread.deliver(payload, media: media) {
            case .delivered, .entrusted:
                onCommentSent?(post.id)
            case .refused(let cause):
                liveCommentCount = max((liveCommentCount ?? post.commentCount) - 1, 0)
                surfaceRefusal(cause)
                CommentSendTrace.log("direct : refus permanent — rendu au composeur, non enfilé")
                restoreRefusedComment(text: trimmed, attachments: staged, place: place)
            case .unqueued:
                liveCommentCount = max((liveCommentCount ?? post.commentCount) - 1, 0)
                showSendError()
                CommentSendTrace.log("composeur : restitution du texte et de \(staged.count) pièce(s)")
                restoreRefusedComment(text: trimmed, attachments: staged, place: place)
            }
        }
    }

    /// Un refus permanent se DIT : la publication fermée entre-temps (#16541)
    /// ferme la feuille, la limite du jour donne son heure, le reste l'erreur.
    private func surfaceRefusal(_ cause: Error) {
        if closure.noteRefusal(cause) { return FeedbackToastManager.shared.showError(CommentsClosedNotice.text) }
        if !DailyGestureLimitNotice.surface(cause) { showSendError() }
    }

    private func showSendError() {
        FeedbackToastManager.shared.showError(String(localized: "feed.comments.send_error", defaultValue: "Erreur lors de l'envoi du commentaire", bundle: .main))
    }

    // MARK: - Comment Deletion

    /// Supprime un commentaire (auteur uniquement, gated par `CommentRowView`).
    /// Retrait optimiste immédiat (racine + ses réponses chargées, ou réponse
    /// avec décrément du compteur du parent) puis appel API. Rollback complet
    /// du snapshot si l'API échoue. Miroir du flux optimiste d'envoi.
    func deleteComment(_ comment: FeedComment, reason: String? = nil) async {
        let previousComments = liveComments
        let previousReplies = repliesMap
        let previousExpanded = expandedThreads
        let previousCount = liveCommentCount

        let current = liveComments ?? post.comments
        let removal = FeedCommentThread(roots: current, replies: repliesMap).removing(comment)
        repliesMap = removal.thread.replies
        let parentDecremented = current.contains { $0.id == comment.parentId && $0.replies > 0 }
        if comment.parentId == nil || parentDecremented { liveComments = removal.thread.roots }
        if comment.parentId == nil { expandedThreads.remove(comment.id) }
        liveCommentCount = max(0, (liveCommentCount ?? post.commentCount) - removal.removedCount)
        if let parentId = comment.parentId, let remaining = removal.thread.replies[parentId] {
            // Met à jour le cache d'aperçu pour ne pas réafficher la réponse
            // supprimée à la ré-ouverture du post.
            await bestEffort("feedCommentsSheet.comments.pruneDeletedReply", category: .cache) { try await CacheCoordinator.shared.comments.save(remaining, for: "replies-\(parentId)") }
        }

        do {
            try await PostService.shared.deleteComment(postId: post.id, commentId: comment.id, reason: reason)
            // Invalidation locale par réécriture : sans elle, la version cachée
            // ressuscitait le commentaire supprimé à la prochaine ouverture
            // (sheet, détail, overlay story lisent la même clé).
            if comment.parentId == nil, let current = liveComments {
                await bestEffort("feedCommentsSheet.comments.pruneDeletedComment", category: .cache) { try await CacheCoordinator.shared.comments.savePreservingFreshness(Self.persistableComments(current), for: "post-\(post.id)") }
            }
            FeedbackToastManager.shared.showSuccess(ContentRemovalKind.successText(reason: reason, deleted: String(localized: "feed.comments.deleted", defaultValue: "Commentaire supprimé", bundle: .main)))
        } catch {
            liveComments = previousComments
            repliesMap = previousReplies
            expandedThreads = previousExpanded
            liveCommentCount = previousCount
            FeedbackToastManager.shared.showError(String(localized: "feed.comments.delete_error", defaultValue: "Impossible de supprimer le commentaire", bundle: .main))
        }
    }
}
