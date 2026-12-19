import XCTest
import GRDB
import MeeshySDK
@testable import Meeshy

/// #24408 — fil OUVERT : une réaction, une réaction de pièce ou une épingle que
/// la passerelle annonce EN CLAIR n'atteint jamais un message chiffré de bout en
/// bout, ni aucun message d'une conversation apprise chiffrée. Modèle de
/// menace : serveur compromis qui fabrique le geste d'un correspondant. Une
/// ligne lisible par le serveur (`server`) reçoit toujours les siens.
@MainActor
final class ConversationSocketHandlerServedSignalTests: XCTestCase {

    private let conversationId = "000000000000000000000099"
    private let currentUserId = "000000000000000000000001"
    private let peerUserId = "000000000000000000000002"

    private struct Harness {
        let sut: ConversationSocketHandler
        let delegate: MockConversationSocketDelegate
        let socket: MockMessageSocket
        let db: DatabaseQueue
        let actor: MessagePersistenceActor
    }

    private func makeHarness(remembered: ServedSignalAdmission.ConversationSeals? = nil) throws -> Harness {
        let db = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: db)
        let actor = MessagePersistenceActor(dbWriter: db, currentUserId: currentUserId, conversationSeals: remembered)
        let socket = MockMessageSocket()
        let sut = ConversationSocketHandler(conversationId: conversationId, currentUserId: currentUserId, messageSocket: socket)
        let delegate = MockConversationSocketDelegate()
        sut.delegate = delegate
        sut.persistence = actor
        sut.armSocketSubscriptions()
        return Harness(sut: sut, delegate: delegate, socket: socket, db: db, actor: actor)
    }

    private func served(_ id: String, isEncrypted: Bool, mode: String?) -> APIMessage {
        let modeField = mode.map { "\"encryptionMode\":\"\($0)\"," } ?? ""
        return JSONStub.decode("""
        {"id":"\(id)","conversationId":"\(conversationId)","senderId":"\(peerUserId)",
         "content":"\(isEncrypted && mode == "e2ee" ? "" : "bonjour")","isEncrypted":\(isEncrypted),\(modeField)
         "messageType":"text","messageSource":"user",
         "createdAt":"2026-12-18T12:00:00.000Z","updatedAt":"2026-12-18T12:00:00.000Z"}
        """)
    }

    private func reaction(_ messageId: String, action: String) -> ReactionUpdateEvent {
        JSONStub.decode("""
        {"messageId":"\(messageId)","conversationId":"\(conversationId)","participantId":"p-peer","userId":"\(peerUserId)",
         "emoji":"🔥","action":"\(action)",
         "aggregation":{"emoji":"🔥","count":\(action == "removed" ? 0 : 1),"participantIds":[],"hasCurrentUser":false},
         "timestamp":"2026-12-18T12:01:00.000Z"}
        """)
    }

    private func attachmentReaction(_ attachmentId: String, messageId: String) -> AttachmentReactionUpdateEvent {
        JSONStub.decode("""
        {"attachmentId":"\(attachmentId)","messageId":"\(messageId)","conversationId":"\(conversationId)",
         "participantId":"p-peer","emoji":"🔥","action":"added","reactionSummary":{"🔥":1}}
        """)
    }

    private func row(_ id: String, in db: DatabaseQueue) async throws -> MessageRecord? {
        try await db.read { try MessageRecord.fetchOne($0, key: id) }
    }

    private func emojis(_ id: String, in db: DatabaseQueue) async throws -> [String] {
        let record = try await row(id, in: db)
        return try record?.reactionsJson.map { try JSONDecoder().decode([MeeshyReaction].self, from: $0) }?.map(\.emoji) ?? []
    }

    private func waitUntil(_ description: String, timeout: TimeInterval = 5, _ condition: () async throws -> Bool) async throws {
        let deadline = Date().addingTimeInterval(timeout)
        while try await !condition() {
            guard Date() < deadline else { return XCTFail("Attente échue : \(description)") }
            try await Task.sleep(nanoseconds: 10_000_000)
        }
    }

    private func drain(_ sut: ConversationSocketHandler) async {
        for _ in 0..<3 {
            await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
                DispatchQueue.main.async { continuation.resume() }
            }
        }
        await sut.awaitPendingSocketEvents()
    }

    // MARK: - reaction:added / reaction:removed

    func test_reactionAdded_onAnEndToEndMessage_writesNothing() async throws {
        let h = try makeHarness()
        try await h.actor.upsertFromAPIMessages([served("m-sealed", isEncrypted: true, mode: "e2ee")])

        h.socket.reactionAdded.send(reaction("m-sealed", action: "added"))
        await drain(h.sut)

        let written = try await emojis("m-sealed", in: h.db)
        XCTAssertEqual(written, [])
    }

    func test_reactionAdded_onAServerReadableMessage_isWritten() async throws {
        let h = try makeHarness()
        try await h.actor.upsertFromAPIMessages([served("m-server", isEncrypted: true, mode: "server")])

        h.socket.reactionAdded.send(reaction("m-server", action: "added"))

        try await waitUntil("la réaction atteint une ligne lisible par le serveur") {
            try await self.emojis("m-server", in: h.db) == ["🔥"]
        }
    }

    func test_reactionAdded_onAClearMessageOfARememberedEndToEndConversation_writesNothing() async throws {
        let sealed = conversationId
        let h = try makeHarness(remembered: { $0 == sealed })
        try await h.actor.upsertFromAPIMessages([served("m-before", isEncrypted: false, mode: nil)])

        h.socket.reactionAdded.send(reaction("m-before", action: "added"))
        await drain(h.sut)

        let written = try await emojis("m-before", in: h.db)
        XCTAssertEqual(written, [])
    }

    func test_reactionRemoved_onAnEndToEndMessage_keepsTheAuthenticatedReaction() async throws {
        let h = try makeHarness()
        try await h.actor.upsertFromAPIMessages([served("m-sealed", isEncrypted: true, mode: "e2ee")])
        try await h.actor.appendReaction(
            localId: "m-sealed", reactionId: "sig_1", messageId: "m-sealed", participantId: nil, emoji: "🔥", ownerUserId: peerUserId
        )

        h.socket.reactionRemoved.send(reaction("m-sealed", action: "removed"))
        await drain(h.sut)

        let written = try await emojis("m-sealed", in: h.db)
        XCTAssertEqual(written, ["🔥"], "le signal authentifié a écrit, l'annonce en clair ne le retire pas")
    }

    func test_reactionRemoved_onAServerReadableMessage_removes() async throws {
        let h = try makeHarness()
        try await h.actor.upsertFromAPIMessages([served("m-server", isEncrypted: true, mode: "server")])
        try await h.actor.appendReaction(
            localId: "m-server", reactionId: "r1", messageId: "m-server", participantId: nil, emoji: "🔥", ownerUserId: peerUserId
        )

        h.socket.reactionRemoved.send(reaction("m-server", action: "removed"))

        try await waitUntil("le retrait atteint une ligne lisible par le serveur") {
            try await self.emojis("m-server", in: h.db).isEmpty
        }
    }

    // MARK: - message:pinned / message:unpinned

    func test_pinned_onAnEndToEndMessage_writesNothing() async throws {
        let h = try makeHarness()
        try await h.actor.upsertFromAPIMessages([served("m-sealed", isEncrypted: true, mode: "e2ee")])

        h.socket.messagePinned.send(MessagePinnedEvent(messageId: "m-sealed", conversationId: conversationId, pinnedBy: "u-forge"))
        await drain(h.sut)

        let record = try await row("m-sealed", in: h.db)
        XCTAssertNotNil(record)
        XCTAssertNil(record?.pinnedAt)
    }

    func test_unpinned_onAnEndToEndMessage_keepsTheAuthenticatedPin() async throws {
        let h = try makeHarness()
        try await h.actor.upsertFromAPIMessages([served("m-sealed", isEncrypted: true, mode: "e2ee")])
        try await h.actor.updatePinned(localId: "m-sealed", pinnedAt: Date(), pinnedBy: peerUserId)

        h.socket.messageUnpinned.send(MessageUnpinnedEvent(messageId: "m-sealed", conversationId: conversationId))
        await drain(h.sut)

        let record = try await row("m-sealed", in: h.db)
        XCTAssertNotNil(record?.pinnedAt)
    }

    func test_pinnedThenUnpinned_onAServerReadableMessage_areWritten() async throws {
        let h = try makeHarness()
        try await h.actor.upsertFromAPIMessages([served("m-server", isEncrypted: true, mode: "server")])

        h.socket.messagePinned.send(MessagePinnedEvent(messageId: "m-server", conversationId: conversationId, pinnedBy: peerUserId))
        try await waitUntil("l'épingle atteint une ligne lisible par le serveur") {
            try await self.row("m-server", in: h.db)?.pinnedAt != nil
        }

        h.socket.messageUnpinned.send(MessageUnpinnedEvent(messageId: "m-server", conversationId: conversationId))
        try await waitUntil("le désépinglage atteint une ligne lisible par le serveur") {
            try await self.row("m-server", in: h.db)?.pinnedAt == nil
        }
    }

    // MARK: - attachment:reaction-added

    private func message(_ id: String, attachmentId: String, isEncrypted: Bool, mode: String?) -> Message {
        Message(
            id: id, conversationId: conversationId, senderId: peerUserId, content: "bonjour",
            isEncrypted: isEncrypted, encryptionMode: mode,
            attachments: [MeeshyMessageAttachment(id: attachmentId, mimeType: "image/jpeg")]
        )
    }

    func test_attachmentReaction_onAnEndToEndMessage_isNotApplied() async throws {
        let h = try makeHarness()
        h.delegate.messages = [message("m-sealed", attachmentId: "att-sealed", isEncrypted: true, mode: "e2ee")]

        h.socket.attachmentReactionAdded.send(attachmentReaction("att-sealed", messageId: "m-sealed"))
        await drain(h.sut)

        XCTAssertTrue(h.delegate.applyAttachmentReactionDeltas.isEmpty)
    }

    func test_attachmentReaction_onAServerReadableMessage_isApplied() async throws {
        let h = try makeHarness()
        h.delegate.messages = [message("m-server", attachmentId: "att-server", isEncrypted: true, mode: "server")]

        h.socket.attachmentReactionAdded.send(attachmentReaction("att-server", messageId: "m-server"))

        try await waitUntil("la réaction de pièce atteint un message lisible par le serveur") {
            h.delegate.applyAttachmentReactionDeltas.map(\.attachmentId) == ["att-server"]
        }
    }

    func test_attachmentReaction_onAClearMessageOfARememberedEndToEndConversation_isNotApplied() async throws {
        let sealed = conversationId
        let h = try makeHarness(remembered: { $0 == sealed })
        h.delegate.messages = [message("m-before", attachmentId: "att-before", isEncrypted: false, mode: nil)]

        h.socket.attachmentReactionAdded.send(attachmentReaction("att-before", messageId: "m-before"))
        await drain(h.sut)

        XCTAssertTrue(h.delegate.applyAttachmentReactionDeltas.isEmpty)
    }
}
