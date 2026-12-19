import Foundation

extension PostService {
    func addComment(postId: String, content: String, parentId: String?, effectFlags: Int?,
                           attachmentIds: [String]?, mobileTranscription: MobileTranscriptionPayload?,
                           originalLanguage: String?) async throws -> APIPostComment {
        try await addComment(postId: postId, content: content, parentId: parentId, effectFlags: effectFlags,
                             attachmentIds: attachmentIds, mobileTranscription: mobileTranscription,
                             originalLanguage: originalLanguage, location: nil)
    }

    /// Seule surcharge qui envoie réellement `location` au gateway — le
    /// commentaire d'un post ET la réponse/commentaire d'une story empruntent
    /// tous deux `POST /posts/:id/comments` (une story est un post de type
    /// STORY), donc ce chemin unique couvre les deux surfaces.
    func addComment(postId: String, content: String, parentId: String?, effectFlags: Int?,
                           attachmentIds: [String]?, mobileTranscription: MobileTranscriptionPayload?,
                           originalLanguage: String?, location: SharedPlace?) async throws -> APIPostComment {
        try await addComment(postId: postId, content: content, parentId: parentId, effectFlags: effectFlags,
                             attachmentIds: attachmentIds, mobileTranscription: mobileTranscription,
                             originalLanguage: originalLanguage, location: location, clientMutationId: nil)
    }

    /// Surcharge porteuse du cmid : envoyé en header `X-Client-Mutation-Id`,
    /// le gateway dédoublonne les rejeux (MutationLog) et ré-émet le cmid dans
    /// l'écho `comment:added` pour la réconciliation optimiste de l'émetteur.
    func addComment(postId: String, content: String, parentId: String?, effectFlags: Int?,
                           attachmentIds: [String]?, mobileTranscription: MobileTranscriptionPayload?,
                           originalLanguage: String?, location: SharedPlace?, clientMutationId: String?) async throws -> APIPostComment {
        try await addComment(postId: postId, content: content, parentId: parentId, effectFlags: effectFlags,
                             attachmentIds: attachmentIds, mobileTranscription: mobileTranscription,
                             originalLanguage: originalLanguage, location: location,
                             clientMutationId: clientMutationId, quotedPostMediaId: nil)
    }

    /// **Le SEUL site qui compose la requête de création d'un commentaire.**
    /// Les trois surcharges au-dessus y mènent — un second site qui composerait
    /// son propre `CreateCommentRequest` retiendrait en silence chaque champ
    /// ajouté ici, ce qui est arrivé ligne pour ligne aux médias joints.
    func addComment(postId: String, content: String, parentId: String?, effectFlags: Int?,
                           attachmentIds: [String]?, mobileTranscription: MobileTranscriptionPayload?,
                           originalLanguage: String?, location: SharedPlace?, clientMutationId: String?,
                           quotedPostMediaId: String?) async throws -> APIPostComment {
        let body = CreateCommentRequest(content: content, parentId: parentId, effectFlags: effectFlags,
                                        attachmentIds: attachmentIds, mobileTranscription: mobileTranscription,
                                        originalLanguage: originalLanguage, location: location,
                                        quotedPostMediaId: quotedPostMediaId)
        guard let clientMutationId, !clientMutationId.isEmpty else {
            let response: APIResponse<APIPostComment> = try await api.post(PostsEndpoint.byPostIdComments(postId: postId), body: body)
            return response.data
        }
        let response: APIResponse<APIPostComment> = try await api.requestWithHeaders(
            PostsEndpoint.byPostIdComments(postId: postId),
            method: "POST",
            body: try JSONEncoder().encode(body),
            queryItems: nil,
            headers: ["X-Client-Mutation-Id": clientMutationId]
        )
        return response.data
    }

    func addComment(
        postId: String,
        content: String,
        parentId: String? = nil,
        effectFlags: Int? = nil,
        clientMutationId: String? = nil
    ) async throws -> APIPostComment {
        guard let clientMutationId, !clientMutationId.isEmpty else {
            return try await addComment(
                postId: postId,
                content: content,
                parentId: parentId,
                effectFlags: effectFlags,
                attachmentIds: nil,
                mobileTranscription: nil,
                originalLanguage: nil
            )
        }
        let body = CreateCommentRequest(content: content, parentId: parentId, effectFlags: effectFlags)
        let response: APIResponse<APIPostComment> = try await api.requestWithHeaders(
            PostsEndpoint.byPostIdComments(postId: postId),
            method: "POST",
            body: try JSONEncoder().encode(body),
            queryItems: nil,
            headers: ["X-Client-Mutation-Id": clientMutationId]
        )
        return response.data
    }

    public func updateComment(postId: String, commentId: String, content: String?, effectFlags: Int?, originalLanguage: String?) async throws -> APIPostComment {
        let body = UpdateCommentRequest(content: content, effectFlags: effectFlags, originalLanguage: originalLanguage)
        let response: APIResponse<APIPostComment> = try await api.patch(
            PostsEndpoint.byPostIdCommentsByCommentId(postId: postId, commentId: commentId), body: body
        )
        return response.data
    }

    /// Traduction d'un commentaire à la demande vers UNE langue (Prisme —
    /// « Exploration ») : fire-and-forget, le résultat arrive via l'événement
    /// socket `comment:translation-updated`. Miroir de `requestTranslation`
    /// (posts) ; `force` rejoue une langue déjà traduite.
    public func requestCommentTranslation(postId: String, commentId: String, targetLanguage: String, force: Bool = false) async throws {
        struct TranslateCommentRequest: Encodable {
            let targetLanguage: String
            let force: Bool?
        }
        // Payload `{ requested: Bool, targetLanguage: String }` — typé a
        // minima : le résultat utile arrive par le socket
        // comment:translation-updated, pas par cette réponse.
        struct TranslateCommentResponse: Decodable {
            let requested: Bool?
        }
        let body = TranslateCommentRequest(targetLanguage: targetLanguage, force: force ? true : nil)
        let _: APIResponse<TranslateCommentResponse> = try await api.post(
            PostsEndpoint.byPostIdCommentsByCommentIdTranslate(postId: postId, commentId: commentId), body: body
        )
    }

    /// Asks the gateway to transcribe (and translate) the voice of a comment
    /// (#24200). The result arrives through `comment:media-updated`, never
    /// through this response, which only says whether it was already there.
    public func requestCommentVoiceTranscription(postId: String, commentId: String, force: Bool = false) async throws {
        struct TranscribeCommentVoiceRequest: Encodable {
            let force: Bool?
        }
        struct TranscribeCommentVoiceResponse: Decodable {
            let status: String?
            let mediaId: String?
        }
        let body = TranscribeCommentVoiceRequest(force: force ? true : nil)
        let _: APIResponse<TranscribeCommentVoiceResponse> = try await api.post(
            PostsEndpoint.byPostIdCommentsByCommentIdTranscribe(postId: postId, commentId: commentId), body: body
        )
    }

    /// `POST …/comments/:commentId/like` — l'emoji VOYAGE (#24722).
    ///
    /// Sans corps, la passerelle applique le défaut `'❤️'` de `LikeSchema` : le
    /// repli REST d'une réaction 🤣 écrivait donc un cœur, ou — avant ce lot —
    /// n'était même pas tenté. La réaction nommée est la seule qui parte.
    public func likeComment(postId: String, commentId: String, emoji: String) async throws {
        struct LikeCommentRequest: Encodable { let emoji: String }
        let _: APIResponse<DiscardedResponseBody> = try await api.post(
            PostsEndpoint.byPostIdCommentsByCommentIdLike(postId: postId, commentId: commentId),
            body: LikeCommentRequest(emoji: emoji)
        )
    }

    public func getComments(postId: String, cursor: String? = nil, limit: Int = 20) async throws -> PaginatedAPIResponse<[APIPostComment]> {
        try await identities.comments { try await api.paginatedRequest(PostsEndpoint.byPostIdComments(postId: postId), cursor: cursor, limit: limit) }
    }

    /// `DELETE …/comments/:commentId/like` — l'emoji VOYAGE, et ici il est
    /// INDISPENSABLE (#24722).
    ///
    /// `UnlikeSchema` est délibérément SANS défaut : une absence de désignation
    /// fait retirer à la passerelle la réaction la PLUS RÉCENTE de l'appelant.
    /// Un retrait sans emoji n'est donc pas « retire le cœur », c'est « retire
    /// n'importe laquelle » — le geste à l'aveugle que la route existe pour
    /// supprimer. Le corps nomme donc toujours la réaction à retirer.
    public func unlikeComment(postId: String, commentId: String, emoji: String) async throws {
        struct UnlikeCommentRequest: Encodable { let emoji: String }
        let _: APIResponse<DiscardedResponseBody> = try await api.delete(
            PostsEndpoint.byPostIdCommentsByCommentIdLike(postId: postId, commentId: commentId),
            body: UnlikeCommentRequest(emoji: emoji)
        )
    }

    public func deleteComment(postId: String, commentId: String) async throws {
        try await deleteComment(postId: postId, commentId: commentId, reason: nil)
    }

    public func deleteComment(postId: String, commentId: String, reason: String?) async throws {
        try await api.deleteRemovingContent(PostsEndpoint.byPostIdCommentsByCommentId(postId: postId, commentId: commentId), reason: reason)
    }

    // MARK: - Comment Replies

    public func getCommentReplies(postId: String, commentId: String, cursor: String? = nil, limit: Int = 20) async throws -> PaginatedAPIResponse<[APIPostComment]> {
        try await identities.comments { try await api.paginatedRequest(PostsEndpoint.byPostIdCommentsByCommentIdReplies(postId: postId, commentId: commentId), cursor: cursor, limit: limit) }
    }
}
