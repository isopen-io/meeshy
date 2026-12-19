import XCTest
@testable import MeeshySDK

/// Wave 1 Task 3.2 — Codable round-trip for every new mutation payload and
/// raw-value stability checks for `OutboxKind`.
///
/// Each payload struct MUST embed `clientMutationId` (the dedup key shared
/// with the gateway `MutationLog` row, Task 3.3) and round-trip through JSON
/// without losing data. The raw-value lock prevents anyone from renaming an
/// enum case and silently breaking persisted outbox rows on existing devices.
final class OutboxKindCodableTests: XCTestCase {

    // MARK: - Enum surface

    func test_allKindsCount_isAtLeast18() {
        XCTAssertGreaterThanOrEqual(
            OutboxKind.allCases.count, 18,
            "Expected 4 existing + 14 new = 18+ kinds, got \(OutboxKind.allCases.count)"
        )
    }

    func test_outboxKind_rawValue_isStable() {
        // Persistence layer relies on raw values (outbox row `kind` column).
        // Lock them down — renaming a case is a migration, not a refactor.
        let expected: Set<String> = [
            "sendMessage", "sendReaction", "editMessage", "deleteMessage",
            "markAsRead", "sendFriendRequest", "respondFriendRequest",
            "blockUser", "unblockUser", "createConversation",
            "updateConversation", "updateProfile", "updateSettings",
            "publishStory", "repostStory", "createPost",
            "toggleLikePost", "createComment", "deleteComment",
            "toggleLikeComment", "repostPost"
        ]
        let actual = Set(OutboxKind.allCases.map(\.rawValue))
        XCTAssertTrue(
            expected.isSubset(of: actual),
            "Missing kinds: \(expected.subtracting(actual))"
        )
    }

    // MARK: - Sync indicator gating

    /// `markAsRead` est un accusé de lecture fire-and-forget : un row coincé
    /// ne doit jamais maintenir le bandeau « Synchronisation… » affiché.
    func test_markAsRead_doesNotCountTowardSyncIndicator() {
        XCTAssertFalse(OutboxKind.markAsRead.countsTowardSyncIndicator)
    }

    /// `markStoryViewed` est le troisième acquittement de la famille : « vu »
    /// binaire, idempotent côté gateway (P2002 no-op), coalescé par storyId,
    /// et sans destination de navigation (`OutboxUIItem.Source.unknown`) — un
    /// tap sur la pastille ne mène nulle part. Une ligne définitivement
    /// échouée squattait donc la pastille de l'écran d'accueil pendant les
    /// 7 jours de rétention `.exhausted`, sans aucun geste pour l'écarter
    /// (observé en prod : « Vues story non synchronisées 7/7 » permanent).
    func test_markStoryViewed_doesNotCountTowardSyncIndicator() {
        XCTAssertFalse(OutboxKind.markStoryViewed.countsTowardSyncIndicator)
    }

    /// Toute autre opération (envoi / édition / suppression de message,
    /// réaction, mutations sociales…) représente une écriture utilisateur
    /// qui justifie l'indicateur de synchronisation.
    ///
    /// `reportAttachmentStatus` et `markStoryViewed` rejoignent `markAsRead`
    /// pour la même raison : c'est de la télémétrie de consommation, pas un
    /// contenu que l'utilisateur attend de voir partir.
    func test_allKindsExceptAcknowledgements_countTowardSyncIndicator() {
        let acquittements: Set<OutboxKind> = [.markAsRead, .reportAttachmentStatus, .markStoryViewed, .consumeAfterRead, .reportContentCapture]
        for kind in OutboxKind.allCases where !acquittements.contains(kind) {
            XCTAssertTrue(
                kind.countsTowardSyncIndicator,
                "\(kind) devrait compter pour l'indicateur de synchronisation"
            )
        }
    }

    /// #8303 — la consommation flamme-œil est un accusé : une ligne coincée
    /// ne doit ni tenir la pastille de synchronisation, ni être gardée à vie.
    func test_consumeAfterRead_isAnAcknowledgement_discardableWhenTerminal() {
        XCTAssertEqual(OutboxKind.consumeAfterRead.rawValue, "consumeAfterRead")
        XCTAssertFalse(OutboxKind.consumeAfterRead.countsTowardSyncIndicator)
        XCTAssertTrue(OutboxKind.consumeAfterRead.isDiscardableWhenTerminal)
    }

    /// #9617 — la déclaration d'une capture est durable mais n'est pas un
    /// contenu de l'utilisateur : ni pastille, ni ligne gardée à vie.
    func test_reportContentCapture_isAnAcknowledgement_discardableWhenTerminal() {
        XCTAssertEqual(OutboxKind.reportContentCapture.rawValue, "reportContentCapture")
        XCTAssertFalse(OutboxKind.reportContentCapture.countsTowardSyncIndicator)
        XCTAssertTrue(OutboxKind.reportContentCapture.isDiscardableWhenTerminal)
    }

    func test_reportContentCapturePayload_roundTrips() throws {
        let report = ContentCaptureReport(
            conversationId: "c1", messageIds: [String(repeating: "a", count: 24)], kind: .recording, captureId: "rec_0123456789"
        )
        let payload = ReportContentCapturePayload(clientMutationId: "cmid_1", report: report)
        let decoded = try JSONDecoder().decode(ReportContentCapturePayload.self, from: JSONEncoder().encode(payload))
        XCTAssertEqual(decoded, payload)
        XCTAssertEqual(decoded.report, report)
    }

    func test_consumeAfterReadPayload_roundTrips() throws {
        let payload = ConsumeAfterReadPayload(clientMutationId: "cmid_1", conversationId: "c1", messageIds: ["m1", "m2"])
        let decoded = try JSONDecoder().decode(ConsumeAfterReadPayload.self, from: JSONEncoder().encode(payload))
        XCTAssertEqual(decoded, payload)
    }

    // MARK: - Payload round-trips

    /// Helper: encode + decode and re-encode, asserting byte-equality on the
    /// second encoding. Catches drift between custom `CodingKeys` and the
    /// auto-synthesized impl that would silently corrupt persisted rows.
    private func roundTrip<T: Codable & Equatable>(_ value: T) throws -> T {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        let decoder = JSONDecoder()
        let data = try encoder.encode(value)
        let decoded = try decoder.decode(T.self, from: data)
        let reEncoded = try encoder.encode(decoded)
        XCTAssertEqual(data, reEncoded, "Round-trip not byte-stable for \(T.self)")
        return decoded
    }

    func test_markAsRead_roundTrips() throws {
        let p = MarkAsReadPayload(
            clientMutationId: "cmid_x",
            conversationId: "c1",
            messageIds: ["m1"]
        )
        let d = try roundTrip(p)
        XCTAssertEqual(d.clientMutationId, "cmid_x")
        XCTAssertEqual(d.conversationId, "c1")
        XCTAssertEqual(d.messageIds, ["m1"])
    }

    func test_sendFriendRequest_roundTrips() throws {
        let p = SendFriendRequestPayload(clientMutationId: "cmid_fr", targetUserId: "u1")
        let d = try roundTrip(p)
        XCTAssertEqual(d.targetUserId, "u1")
    }

    func test_respondFriendRequest_roundTrips() throws {
        let p = RespondFriendRequestPayload(
            clientMutationId: "cmid_rfr",
            friendRequestId: "fr1",
            action: .accept
        )
        let d = try roundTrip(p)
        XCTAssertEqual(d.action, .accept)
        let reject = RespondFriendRequestPayload(
            clientMutationId: "cmid_rfr2",
            friendRequestId: "fr2",
            action: .reject
        )
        let dr = try roundTrip(reject)
        XCTAssertEqual(dr.action, .reject)
    }

    func test_blockUser_roundTrips() throws {
        let p = BlockUserPayload(clientMutationId: "cmid_b", targetUserId: "u")
        let d = try roundTrip(p)
        XCTAssertEqual(d.targetUserId, "u")
    }

    func test_unblockUser_roundTrips() throws {
        let p = UnblockUserPayload(clientMutationId: "cmid_ub", targetUserId: "u")
        let d = try roundTrip(p)
        XCTAssertEqual(d.targetUserId, "u")
    }

    func test_createConversation_roundTrips() throws {
        let p = CreateConversationPayload(
            clientMutationId: "cmid_cc",
            type: "group",
            title: "Team",
            participantIds: ["u1", "u2", "u3"]
        )
        let d = try roundTrip(p)
        XCTAssertEqual(d.type, "group")
        XCTAssertEqual(d.title, "Team")
        XCTAssertEqual(d.participantIds, ["u1", "u2", "u3"])
    }

    func test_updateConversation_roundTrips() throws {
        let p = UpdateConversationPayload(
            clientMutationId: "cmid_uc",
            conversationId: "c1",
            title: "Renamed",
            description: nil,
            avatarUrl: "https://x/a.png"
        )
        let d = try roundTrip(p)
        XCTAssertEqual(d.title, "Renamed")
        XCTAssertNil(d.description)
        XCTAssertEqual(d.avatarUrl, "https://x/a.png")
    }

    func test_updateProfile_roundTrips() throws {
        let p = UpdateProfilePayload(
            clientMutationId: "cmid_up",
            displayName: "Alice",
            bio: nil,
            avatarUrl: nil
        )
        let d = try roundTrip(p)
        XCTAssertEqual(d.displayName, "Alice")
    }

    func test_updateSettings_roundTrips() throws {
        // Phase C — the payload now carries an opaque `body` Data blob
        // alongside the category name so the dispatcher can route to
        // `PATCH /me/preferences/:cat` without inflating OutboxKind with
        // 7 cases. See `MutationPayloadsTests.test_updateSettingsPayload_*`
        // for the new contract.
        let bodyJSON = #"{"showReadReceipts":true}"#
        let bodyData = try XCTUnwrap(bodyJSON.data(using: .utf8))
        let p = UpdateSettingsPayload(
            clientMutationId: "cmid_us",
            category: "privacy",
            body: bodyData
        )
        let d = try roundTrip(p)
        XCTAssertEqual(d.category, "privacy")
        XCTAssertEqual(d.body, bodyData)
        XCTAssertEqual(d.clientMutationId, "cmid_us")
    }

    func test_publishStory_roundTrips() throws {
        let p = PublishStoryPayload(
            clientMutationId: "cmid_ps",
            offlineQueueItemId: "ofq-1"
        )
        let d = try roundTrip(p)
        XCTAssertEqual(d.offlineQueueItemId, "ofq-1")
    }

    func test_repostStory_roundTrips() throws {
        let p = RepostStoryPayload(
            clientMutationId: "cmid_rs",
            originalStoryId: "s1",
            targetConversationId: "c1"
        )
        let d = try roundTrip(p)
        XCTAssertEqual(d.originalStoryId, "s1")
        XCTAssertEqual(d.targetConversationId, "c1")
    }

    /// Fil rouge du repost (lot 7, tâche 7.5) — `.repostPost`, distinct de
    /// `.repostStory` (`RepostStoryPayload`, repost privé en conversation)
    /// juste au-dessus.
    func test_repostPost_roundTrips() throws {
        let p = RepostPostPayload(
            clientMutationId: "cmid_rp",
            postId: "p1",
            targetType: "POST",
            content: "My take",
            isQuote: true,
            visibility: "FRIENDS"
        )
        let d = try roundTrip(p)
        XCTAssertEqual(d.postId, "p1")
        XCTAssertEqual(d.targetType, "POST")
        XCTAssertEqual(d.content, "My take")
        XCTAssertTrue(d.isQuote)
        XCTAssertEqual(d.visibility, "FRIENDS")
    }

    func test_createPost_roundTrips() throws {
        let p = CreatePostPayload(
            clientMutationId: "cmid_cp",
            content: "hello",
            attachmentIds: ["a1"],
            visibility: "friends"
        )
        let d = try roundTrip(p)
        XCTAssertEqual(d.content, "hello")
        XCTAssertEqual(d.attachmentIds, ["a1"])
        XCTAssertEqual(d.visibility, "friends")
    }

    func test_toggleLikePost_roundTrips() throws {
        let p = ToggleLikePostPayload(
            clientMutationId: "cmid_tlp",
            postId: "p1",
            liked: true
        )
        let d = try roundTrip(p)
        XCTAssertTrue(d.liked)
    }

    func test_createComment_roundTrips() throws {
        let p = CreateCommentPayload(
            clientMutationId: "cmid_cm",
            postId: "p1",
            parentCommentId: nil,
            content: "first!",
            originalLanguage: "en", authorId: "user-1"
        )
        let d = try roundTrip(p)
        XCTAssertEqual(d.content, "first!")
        XCTAssertNil(d.parentCommentId)
        XCTAssertEqual(d.originalLanguage, "en")
    }

    func test_deleteComment_roundTrips() throws {
        let p = DeleteCommentPayload(clientMutationId: "cmid_dc", commentId: "c1")
        let d = try roundTrip(p)
        XCTAssertEqual(d.commentId, "c1")
    }

    func test_toggleLikeComment_roundTrips() throws {
        let p = ToggleLikeCommentPayload(
            clientMutationId: "cmid_tlc",
            commentId: "c1",
            liked: false,
            postId: "p1",
            emoji: "🤣"
        )
        let d = try roundTrip(p)
        XCTAssertFalse(d.liked)
    }
}
