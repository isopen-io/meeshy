import XCTest
import MeeshySDK
@testable import Meeshy

/// Le corps de `POST /posts/:id/like` tel que la file durable l'émet.
///
/// Une réaction de story rejouée depuis l'outbox emprunte la route du like de
/// post ; ce qui la distingue, c'est l'emoji dans le corps — et c'est ce corps-ci
/// qui atteint le serveur. Un emoji qui survit jusqu'au payload persisté mais
/// que ce corps n'écrit pas arriverait au gateway comme un like `❤️` par
/// défaut : la réaction changerait de visage au dernier saut.
final class OutboxDispatcherToggleLikePostEncodingTests: XCTestCase {

    private func makePayload(emoji: String?) -> ToggleLikePostPayload {
        ToggleLikePostPayload(
            clientMutationId: "cmid_00000000-0000-4000-8000-000000000021",
            postId: "story-1",
            liked: true,
            emoji: emoji
        )
    }

    func test_encoded_forReactionWithEmoji_carriesTheEmojiAsTheOnlyKey() throws {
        let data = try XCTUnwrap(try ToggleLikePostBody.encoded(for: makePayload(emoji: "🔥")))
        let json = try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])

        XCTAssertEqual(json["emoji"] as? String, "🔥")
        XCTAssertEqual(json.count, 1, "`LikeSchema` ne lit que `emoji` : rien d'autre ne doit partir")
    }

    func test_encoded_forPlainLike_returnsNil() throws {
        XCTAssertNil(
            try ToggleLikePostBody.encoded(for: makePayload(emoji: nil)),
            "Un like simple garde son corps vide — le gateway applique son défaut"
        )
    }
}

/// Le corps de `POST|DELETE /posts/:postId/comments/:commentId/like` tel que la
/// file durable l'émet (#24817).
///
/// Il partait `nil`, et les deux sens se trompaient alors en SILENCE : à la
/// pose, la passerelle appliquait le défaut `'❤️'` de `LikeSchema` — un 🤣
/// rejoué s'écrivait en cœur — et au retrait, `UnlikeSchema` étant sans défaut,
/// elle retirait la réaction la PLUS RÉCENTE de l'appelant, donc peut-être une
/// autre que celle touchée. Rien ne rougissait : la réaction s'écrivait, elle
/// n'était pas la bonne.
///
/// **Il vit dans ce fichier-ci, et c'est une contrainte mesurée.** Un fichier
/// de test NEUF doit être inscrit au `project.pbxproj` COMMITTÉ
/// (`check_test_registration.sh`, #6839), ce que seul `xcodegen generate`
/// produit — absent des conteneurs de session. Un fichier neuf poussé d'ici
/// serait soit un pbxproj édité à la main (interdit), soit une suite jamais
/// jouée qui ne rougit nulle part. Son hôte est donc le témoin du corps
/// JUMEAU, celui du like de post, dont il nomme précisément la différence.
final class OutboxDispatcherToggleLikeCommentEncodingTests: XCTestCase {

    private func makePayload(emoji: String) -> ToggleLikeCommentPayload {
        ToggleLikeCommentPayload(
            clientMutationId: "cmid_00000000-0000-4000-8000-000000000022",
            commentId: "comment-1",
            liked: true,
            postId: "post-1",
            emoji: emoji
        )
    }

    /// Écrit sur 🤣, jamais sur ❤️ : sur le cœur, un corps absent et un corps
    /// qui nomme l'emoji rendent le MÊME verdict côté passerelle — le témoin ne
    /// pourrait pas tomber (leçon 261).
    func test_encoded_carriesTheEmojiAsTheOnlyKey() throws {
        let data = try ToggleLikeCommentBody.encoded(for: makePayload(emoji: "🤣"))
        let json = try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])

        XCTAssertEqual(json["emoji"] as? String, "🤣")
        XCTAssertEqual(json.count, 1, "`LikeSchema` / `UnlikeSchema` ne lisent que `emoji` : rien d'autre ne doit partir")
    }

    /// **Il n'existe pas de corps vide ici** — c'est la différence avec
    /// `ToggleLikePostBody`, où un like SIMPLE garde son corps vide. Une ligne
    /// gravée avant le champ écrit son repli, elle ne le tait pas.
    func test_encoded_forARowWrittenBeforeTheField_writesTheHeartInsteadOfOmittingIt() throws {
        let legacy = try JSONDecoder().decode(
            ToggleLikeCommentPayload.self,
            from: try JSONSerialization.data(withJSONObject: [
                "clientMutationId": "cmid_00000000-0000-4000-8000-000000000023",
                "commentId": "comment-legacy",
                "liked": false,
            ])
        )

        let data = try ToggleLikeCommentBody.encoded(for: legacy)
        let json = try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])

        XCTAssertEqual(json["emoji"] as? String, ToggleLikeCommentPayload.legacyEmoji)
    }

    // MARK: - La requête composée

    private func makeRecord(conversationId: String) -> OutboxRecord {
        OutboxRecord(
            id: "ofqm_cmid_00000000-0000-4000-8000-000000000024",
            kind: .toggleLikeComment,
            conversationId: conversationId,
            clientMessageId: "cmid_00000000-0000-4000-8000-000000000024",
            payload: Data()
        )
    }

    func test_request_forAPose_asksPOSTOnTheCommentLikeRoute() throws {
        let request = try XCTUnwrap(
            try ToggleLikeCommentRequest(record: makeRecord(conversationId: "post-1"),
                                         payload: makePayload(emoji: "🤣"))
        )

        XCTAssertEqual(request.method, "POST")
        XCTAssertEqual(request.headers["X-Client-Mutation-Id"], "cmid_00000000-0000-4000-8000-000000000022")
        let json = try XCTUnwrap(try JSONSerialization.jsonObject(with: request.body) as? [String: Any])
        XCTAssertEqual(json["emoji"] as? String, "🤣")
    }

    /// **Le retrait est le sens où l'emoji est INDISPENSABLE** : `UnlikeSchema`
    /// est sans défaut, donc un corps muet fait retirer à la passerelle la
    /// réaction la PLUS RÉCENTE de l'appelant — pas celle qu'on vient de
    /// toucher.
    func test_request_forARetrait_asksDELETEAndStillNamesTheEmoji() throws {
        let payload = ToggleLikeCommentPayload(
            clientMutationId: "cmid_00000000-0000-4000-8000-000000000025",
            commentId: "comment-1",
            liked: false,
            postId: "post-1",
            emoji: "👎"
        )

        let request = try XCTUnwrap(try ToggleLikeCommentRequest(record: makeRecord(conversationId: "post-1"), payload: payload))

        XCTAssertEqual(request.method, "DELETE")
        let json = try XCTUnwrap(try JSONSerialization.jsonObject(with: request.body) as? [String: Any])
        XCTAssertEqual(json["emoji"] as? String, "👎")
    }

    /// L'ancre reste une SOURCE du postId, et la seule des lignes gravées avant
    /// le champ : une charge sans `postId` sous une ancre utilisable compose
    /// quand même sa requête.
    func test_request_whenOnlyTheAnchorNamesThePost_stillComposes() throws {
        let legacy = try JSONDecoder().decode(
            ToggleLikeCommentPayload.self,
            from: try JSONSerialization.data(withJSONObject: [
                "clientMutationId": "cmid_00000000-0000-4000-8000-000000000026",
                "commentId": "comment-legacy",
                "liked": true,
            ])
        )

        XCTAssertNotNil(try ToggleLikeCommentRequest(record: makeRecord(conversationId: "post-anchored"), payload: legacy))
    }

    func test_request_whenNeitherPayloadNorAnchorNamesThePost_isNil() throws {
        let legacy = try JSONDecoder().decode(
            ToggleLikeCommentPayload.self,
            from: try JSONSerialization.data(withJSONObject: [
                "clientMutationId": "cmid_00000000-0000-4000-8000-000000000027",
                "commentId": "comment-legacy",
                "liked": true,
            ])
        )

        XCTAssertNil(
            try ToggleLikeCommentRequest(record: makeRecord(conversationId: OfflineQueue.globalConversationSentinel),
                                         payload: legacy),
            "aucune des deux sources ne nomme le post : la ligne ne désigne aucune route"
        )
    }
}

/// Le corps de `DELETE /posts/:postId/comments/:commentId` tel que la file
/// durable l'émet (#24930).
///
/// Il partait `nil` INCONDITIONNELLEMENT, et le genre n'avait de toute façon
/// aucun enfileur de production : le dispatcher était déclaré, testé depuis un
/// enregistrement fabriqué à la main, et ARMÉ. Les trois sites qui suppriment
/// un commentaire passent tous un `reason` — enfiler le genre tel quel aurait
/// échangé un geste perdu TOUT DE SUITE contre un geste perdu PLUS TARD : la
/// passerelle refuse en `400 MODERATION_REASON_REQUIRED` un retrait de tiers
/// sans motif, la ligne s'épuise, et le commentaire reste en base sans audit
/// ni avis à son auteur.
///
/// **Il vit dans ce fichier-ci, et c'est la contrainte mesurée que l'hôte
/// jumeau ci-dessus énonce** : un fichier de test NEUF doit être inscrit au
/// `project.pbxproj` COMMITTÉ (`check_test_registration.sh`, #6839), ce que
/// seul `xcodegen generate` produit — absent des conteneurs de session.
final class OutboxDispatcherDeleteCommentEncodingTests: XCTestCase {

    private func makePayload(reason: String?) -> DeleteCommentPayload {
        DeleteCommentPayload(
            clientMutationId: "cmid_00000000-0000-4000-8000-000000000023",
            commentId: "comment-1",
            reason: reason
        )
    }

    func test_encoded_forModerationRemoval_carriesTheReasonAsTheOnlyKey() throws {
        let data = try XCTUnwrap(try DeleteCommentBody.encoded(for: makePayload(reason: "Propos haineux")))
        let json = try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])

        XCTAssertEqual(json["reason"] as? String, "Propos haineux")
        XCTAssertEqual(json.count, 1, "la passerelle ne lit que `reason` sur ce corps : rien d'autre ne doit partir")
    }

    func test_encoded_forAuthorRemoval_returnsNil() throws {
        XCTAssertNil(
            try DeleteCommentBody.encoded(for: makePayload(reason: nil)),
            "un auteur qui retire son propre commentaire envoie le DELETE sans corps, à l'octet près celui d'avant ce lot"
        )
    }

    /// La charge est DURABLE : une ligne gravée avant le champ se décode en
    /// retrait d'AUTEUR, la seule lecture qu'un tel enregistrement autorise —
    /// sans quoi la mise à jour perdrait les mutations en attente.
    func test_legacyRowWithoutReason_decodesAsAnAuthorRemoval() throws {
        let legacy = Data(#"{"clientMutationId":"cmid_legacy","commentId":"comment-9"}"#.utf8)

        let payload = try JSONDecoder().decode(DeleteCommentPayload.self, from: legacy)

        XCTAssertNil(payload.reason)
        XCTAssertNil(try DeleteCommentBody.encoded(for: payload))
    }

    /// Le motif SURVIT au disque. Un champ qui se perd au tour de la base
    /// rendrait le correctif muet : le rejeu repartirait sans motif, donc
    /// refusé, exactement comme avant ce lot.
    func test_reason_survivesACodableRoundTrip() throws {
        let sent = makePayload(reason: "Spam répété")

        let restored = try JSONDecoder().decode(
            DeleteCommentPayload.self, from: JSONEncoder().encode(sent)
        )

        XCTAssertEqual(restored, sent)
        XCTAssertEqual(restored.reason, "Spam répété")
    }

    // MARK: - La requête composée

    private func makeRecord(anchor: String, payload: DeleteCommentPayload) throws -> OutboxRecord {
        OutboxRecord(
            kind: .deleteComment,
            conversationId: anchor,
            clientMessageId: payload.clientMutationId,
            payload: try JSONEncoder().encode(payload)
        )
    }

    /// Le corps atteint la REQUÊTE, pas seulement l'encodeur : un motif qui
    /// s'arrête au `DeleteCommentBody` n'aurait corrigé personne.
    func test_request_forModerationRemoval_carriesTheReasonBody() throws {
        let payload = makePayload(reason: "Propos haineux")

        let request = try XCTUnwrap(try DeleteCommentRequest(
            record: try makeRecord(anchor: "post-1", payload: payload), payload: payload
        ))

        XCTAssertEqual(request.method, "DELETE")
        XCTAssertEqual(request.headers["X-Client-Mutation-Id"], payload.clientMutationId)
        let json = try XCTUnwrap(
            try JSONSerialization.jsonObject(with: try XCTUnwrap(request.body)) as? [String: Any]
        )
        XCTAssertEqual(json["reason"] as? String, "Propos haineux")
    }

    func test_request_forAuthorRemoval_sendsNoBody() throws {
        let payload = makePayload(reason: nil)

        let request = try XCTUnwrap(try DeleteCommentRequest(
            record: try makeRecord(anchor: "post-1", payload: payload), payload: payload
        ))

        XCTAssertNil(request.body, "le retrait d'un auteur part sans corps, à l'octet près comme avant #24930")
    }

    /// Une ligne sans ancre ne désigne AUCUNE route : la composer contre le
    /// sentinelle fabriquerait l'adresse `/posts/global/comments/…`.
    func test_request_withoutAnchor_isNil() throws {
        let payload = makePayload(reason: "Propos haineux")

        XCTAssertNil(try DeleteCommentRequest(
            record: try makeRecord(anchor: OfflineQueue.globalConversationSentinel, payload: payload),
            payload: payload
        ))
    }
}

/// **La porte d'entrée de la file durable pour un retrait** (#25021).
///
/// #24930 enfilait sur N'IMPORTE QUELLE erreur, ce qui faisait entrer les refus
/// TERMINAUX — et un refus enfilé réussit à l'écran puis échoue en base, sans
/// que personne ne l'apprenne. Les témoins qui l'ont attrapé n'étaient pas
/// périmés par #24930 : ils nommaient la moitié de la règle qui lui manquait
/// (`CommentMenuPolicyTests.test_remove_refused_restoresTheThreadAndTheCount`,
/// `PostDetailCommentsTests.test_deleteComment_failure_rollsBack`).
///
/// Les témoins ci-dessous portent sur le `403` et sur l'erreur INCONNUE, jamais
/// sur un `503` seul : c'est le sens FERMÉ qui est la décision du lot, et un
/// témoin posé sur le seul cas ouvert ne pourrait pas tomber sous l'ancienne
/// règle (leçon 261).
final class CommentDeletionRetryEligibilityTests: XCTestCase {

    func test_terminalRefusal_doesNotQueue() {
        XCTAssertFalse(CommentDeletionRetry.mayQueue(APIError.serverError(403, "forbidden")),
                       "un appelant non admis à modérer n'a rien à rejouer")
        XCTAssertFalse(CommentDeletionRetry.mayQueue(APIError.serverError(400, "MODERATION_REASON_REQUIRED")))
        XCTAssertFalse(CommentDeletionRetry.mayQueue(APIError.serverError(409, "conflict")))
        XCTAssertFalse(CommentDeletionRetry.mayQueue(APIError.unauthorized))
    }

    /// FAIL-CLOSED : ce qu'on ne reconnaît pas ne s'enfile pas.
    func test_unknownError_doesNotQueue() {
        XCTAssertFalse(CommentDeletionRetry.mayQueue(NSError(domain: "test", code: 500)),
                       "une erreur opaque n'est pas une preuve que le rejeu aboutira")
    }

    /// Et le hors-ligne RÉEL enfile toujours — c'est la raison d'être de #24930.
    func test_offlineAndOverload_stillQueue() {
        XCTAssertTrue(CommentDeletionRetry.mayQueue(URLError(.notConnectedToInternet)))
        XCTAssertTrue(CommentDeletionRetry.mayQueue(URLError(.networkConnectionLost)))
        XCTAssertTrue(CommentDeletionRetry.mayQueue(URLError(.timedOut)))
        XCTAssertTrue(CommentDeletionRetry.mayQueue(APIError.networkError(URLError(.notConnectedToInternet))))
        XCTAssertTrue(CommentDeletionRetry.mayQueue(APIError.serverError(503, "unavailable")))
        XCTAssertTrue(CommentDeletionRetry.mayQueue(APIError.serverError(429, "slow down")))
    }
}
