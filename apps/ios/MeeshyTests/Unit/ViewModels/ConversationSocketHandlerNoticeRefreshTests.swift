import XCTest
import GRDB
import MeeshySDK
@testable import Meeshy

/// #8633 — la conversation OUVERTE reçoit la ligne d'arrivées de Meeshy
/// Global complétée par le serveur en `message:edited` avec `isEdited: false`.
/// Le contenu suit ; le drapeau « modifié » n'est posé que si la charge le dit.
@MainActor
final class ConversationSocketHandlerNoticeRefreshTests: XCTestCase {

    private let conversationId = "000000000000000000000099"

    private func makeSUT() throws -> (ConversationSocketHandler, MockMessageSocket, DatabaseQueue, MockConversationSocketDelegate) {
        let db = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: db)
        let socket = MockMessageSocket()
        let sut = ConversationSocketHandler(
            conversationId: conversationId,
            currentUserId: "000000000000000000000001",
            messageSocket: socket
        )
        let delegate = MockConversationSocketDelegate()
        sut.delegate = delegate
        sut.persistence = MessagePersistenceActor(dbWriter: db)
        sut.armSocketSubscriptions()
        return (sut, socket, db, delegate)
    }

    private func seedNotice(in db: DatabaseQueue) throws {
        let record = MessageRecord(
            localId: "m-arrivals", serverId: "m-arrivals",
            conversationId: conversationId, senderId: "000000000000000000000002",
            content: "Aïcha vient d’arriver", originalLanguage: "fr",
            messageType: "system", messageSource: "system", contentType: "text",
            state: .delivered, retryCount: 0, lastError: nil,
            isEncrypted: false, encryptionMode: nil, encryptedPayload: nil,
            replyToId: nil, storyReplyToId: nil,
            forwardedFromId: nil, forwardedFromConversationId: nil,
            replyToJson: nil, forwardedFromJson: nil,
            expiresAt: nil, effectFlags: 0,
            maxViewOnceCount: nil, viewOnceCount: 0,
            isEdited: false, editedAt: nil, deletedAt: nil,
            pinnedAt: nil, pinnedBy: nil,
            senderName: nil, senderUsername: nil,
            senderColor: nil, senderAvatarURL: nil,
            deliveredCount: 0, readCount: 0,
            deliveredToAllAt: nil, readByAllAt: nil,
            createdAt: Date(), sentAt: nil,
            deliveredAt: nil, readAt: nil, updatedAt: Date(),
            attachmentsJson: nil, reactionsJson: nil,
            reactionCount: 0, currentUserReactionsJson: nil,
            mentionedUsersJson: nil,
            cachedBubbleWidth: nil, cachedBubbleHeight: nil,
            cachedLastLineWidth: nil, cachedLineCount: nil,
            cachedTimestampInline: nil,
            layoutVersion: 0, layoutMaxWidth: nil, changeVersion: 0
        )
        try db.write { try record.insert($0) }
    }

    private func served(isEdited: Bool) -> APIMessage {
        JSONStub.decode("""
        {
            "id":"m-arrivals",
            "conversationId":"\(conversationId)",
            "senderId":"000000000000000000000002",
            "content":"Tom et Aïcha viennent d’arriver",
            "messageType":"system","messageSource":"system",
            "isEdited":\(isEdited),
            "editedAt":"2026-09-28T09:04:00.000Z",
            "createdAt":"2026-09-28T09:00:00.000Z",
            "metadata":{"kind":"members-arrived","count":2}
        }
        """)
    }

    private func storedRow(in db: DatabaseQueue) async throws -> MessageRecord? {
        try await Task.sleep(nanoseconds: 300_000_000)
        return try await db.read { try MessageRecord.fetchOne($0, key: "m-arrivals") }
    }

    func test_messageEdited_servedNotEdited_updatesContentWithoutMarkingEdited() async throws {
        let (sut, socket, db, delegate) = try makeSUT()
        _ = (sut, delegate)
        try seedNotice(in: db)

        socket.simulateMessageEdited(served(isEdited: false))

        let row = try await storedRow(in: db)
        XCTAssertEqual(row?.content, "Tom et Aïcha viennent d’arriver")
        XCTAssertEqual(row?.isEdited, false, "une ligne complétée par le serveur n'est pas une édition")
    }

    func test_messageEdited_servedEdited_marksEdited() async throws {
        let (sut, socket, db, delegate) = try makeSUT()
        _ = (sut, delegate)
        try seedNotice(in: db)

        socket.simulateMessageEdited(served(isEdited: true))

        let row = try await storedRow(in: db)
        XCTAssertEqual(row?.content, "Tom et Aïcha viennent d’arriver")
        XCTAssertEqual(row?.isEdited, true)
    }

    // MARK: - #18830 — l'avis de capture remis sous le même id se réécrit

    private func captureNotice(count: Int, messageType: String = "system") -> APIMessage {
        JSONStub.decode("""
        {
            "id":"m-capture",
            "conversationId":"\(conversationId)",
            "senderId":"000000000000000000000002",
            "content":"Alice a capturé l’éphémère du 07/10/2026 à 12:05 (UTC)",
            "messageType":"\(messageType)","messageSource":"system",
            "createdAt":"2026-10-07T12:06:00.000Z",
            "metadata":{"kind":"content-capture",
                "actor":{"participantId":"p-actor","displayName":"Alice","isAnonymous":false},
                "capturedMessageId":"aaaaaaaaaaaaaaaaaaaaaaaa","nature":"timed-flame","outcome":"announced",
                "captureKind":"screenshot","sentAt":"2026-10-07T12:05:00.000Z","count":\(count)}
        }
        """)
    }

    func test_captureNotice_redeliveredUnderSameId_rewritesItsCount() async throws {
        let (sut, socket, db, delegate) = try makeSUT()
        _ = delegate
        await sut.persistence?.start()

        socket.simulateMessage(captureNotice(count: 2))
        try await Task.sleep(nanoseconds: 300_000_000)
        socket.simulateMessage(captureNotice(count: 3))

        try await Task.sleep(nanoseconds: 300_000_000)
        let stored = try await db.read { try MessageRecord.fetchOne($0, key: "m-capture") }
        XCTAssertEqual(stored?.toMessage(currentUserId: "000000000000000000000001").captureNotice?.count, 3, "la seconde remise de l'avis le réécrit")
    }

    // MARK: - #26333 — une trace et un réglage du fil réécrits par le serveur

    private func trace(count: Int, updatedAt: String, extra: String = "") -> APIMessage {
        JSONStub.decode("""
        {
            "id":"m-trace",
            "conversationId":"\(conversationId)",
            "senderId":"000000000000000000000002",
            "content":"Awa a épié la conversation",
            "messageType":"system","messageSource":"system",
            "createdAt":"2026-12-24T12:10:00.000Z","updatedAt":"\(updatedAt)"\(extra),
            "metadata":{"kind":"conversation-trace","action":"peek","count":\(count),
                "actor":{"participantId":"p-awa","displayName":"Awa","isAnonymous":false}}
        }
        """)
    }

    private func storedTrace(in db: DatabaseQueue) async throws -> MeeshyMessage? {
        try await Task.sleep(nanoseconds: 300_000_000)
        return try await db.read { try MessageRecord.fetchOne($0, key: "m-trace") }?
            .toMessage(currentUserId: "000000000000000000000001")
    }

    func test_messageEdited_trace_rewritesTheWholeLine_withoutMarkingEdited() async throws {
        let (sut, socket, db, delegate) = try makeSUT()
        await sut.persistence?.start()

        socket.simulateMessage(trace(count: 1, updatedAt: "2026-12-24T12:10:00.000Z"))
        _ = try await storedTrace(in: db)
        socket.simulateMessageEdited(trace(
            count: 3, updatedAt: "2026-12-24T12:14:00.000Z",
            extra: #","isEdited":false,"editedAt":"2026-12-24T12:14:00.000Z","lifetimeSeconds":3600,"lifetimeEndsAt":"2026-12-24T13:14:00.000Z""#))

        let stored = try await storedTrace(in: db)
        guard case .trace(let peek)? = stored?.threadNotice else { return XCTFail("la ligne reste une trace") }
        XCTAssertEqual(peek.count, 3)
        XCTAssertEqual(stored?.isEdited, false)
        XCTAssertEqual(stored?.lifetime?.seconds, 3_600, "sa durée de vie change avec elle")
        XCTAssertEqual(stored?.createdAt, trace(count: 1, updatedAt: "2026-12-24T12:10:00.000Z").createdAt, "elle garde sa place")
        XCTAssertNil(delegate.lastUnreadMessage, "une trace ne compte pas en non-lue")
    }

    // MARK: - #26334 — la modification d'une réponse dit aussi ce que devient sa citation

    private func editedReply(_ quote: String) -> APIMessage {
        JSONStub.decode("""
        {
            "id":"m-reply","conversationId":"\(conversationId)","senderId":"000000000000000000000002",
            "content":"J'arrive à midi","messageType":"text","messageSource":"user","isEdited":true,
            "createdAt":"2026-12-24T12:00:00.000Z","editedAt":"2026-12-24T12:14:00.000Z","replyToId":"m-cite"\(quote)
        }
        """)
    }

    func test_messageEdited_onlyAWithdrawnQuote_leavesTheReply() async throws {
        let quote = ReplyReference(messageId: "m-cite", authorName: "Awa", previewText: "Code 4521")
        for withdrawn in [false, true] {
            let (sut, socket, db, delegate) = try makeSUT()
            _ = (sut, delegate)
            var reply = MessageStoreObservationHelper.makeRecord(localId: "m-reply", conversationId: conversationId)
            reply.serverId = "m-reply"
            reply.replyToId = "m-cite"
            reply.replyToJson = try JSONEncoder().encode(quote)
            let seeded = reply
            try await db.write { try seeded.insert($0) }

            socket.simulateMessageEdited(editedReply(withdrawn ? #","replyTo":null"# : ""))
            try await Task.sleep(nanoseconds: 300_000_000)

            let stored = try await db.read { try MessageRecord.fetchOne($0, key: "m-reply") }
            XCTAssertEqual(stored?.content, "J'arrive à midi")
            XCTAssertEqual(stored?.replyToId, "m-cite")
            let kept = try stored?.replyToJson.map { try JSONDecoder().decode(ReplyReference.self, from: $0) }
            XCTAssertEqual(kept, withdrawn ? nil : quote)
        }
    }

    func test_refreshesKnownNotice_aThreadNoticeToo() {
        let peek = trace(count: 1, updatedAt: "2026-12-24T12:10:00.000Z")
        XCTAssertTrue(ConversationIncomingMessageReconciler.refreshesKnownNotice(peek, known: true))
        XCTAssertFalse(ConversationIncomingMessageReconciler.refreshesKnownNotice(peek, known: false))
    }

    func test_refreshesKnownNotice_onlyAKnownCaptureNotice() {
        XCTAssertTrue(ConversationIncomingMessageReconciler.refreshesKnownNotice(captureNotice(count: 2), known: true))
        XCTAssertFalse(ConversationIncomingMessageReconciler.refreshesKnownNotice(captureNotice(count: 2), known: false))
        XCTAssertFalse(ConversationIncomingMessageReconciler.refreshesKnownNotice(served(isEdited: false), known: true))
        XCTAssertFalse(
            ConversationIncomingMessageReconciler.refreshesKnownNotice(captureNotice(count: 2, messageType: "text"), known: true),
            "seul un message SYSTÈME est un avis : une métadonnée posée sur une parole ne réécrit rien"
        )
    }
}
