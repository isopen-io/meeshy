import XCTest
import GRDB
@testable import MeeshySDK

/// #24408 — l'écriture de ce que la passerelle ANNONCE EN CLAIR (`reaction:added`,
/// `reaction:removed`, `message:pinned`, `message:unpinned`). Modèle de menace :
/// serveur compromis qui fabrique le geste d'un correspondant. Les signaux
/// authentifiés (libsignal) écrivent par l'acteur, que rien ne filtre.
final class ServedSignalStoreTests: XCTestCase {
    private let sealedConversation = "6ab16c0b67c87be0efa9a50e"
    private let clearConversation = "6ab16c0b67c87be0efa9a50f"

    private func makeStore(
        remembered: ServedSignalAdmission.ConversationSeals? = nil
    ) throws -> (store: ServedSignalStore, actor: MessagePersistenceActor, queue: DatabaseQueue) {
        let queue = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: queue)
        let actor = MessagePersistenceActor(dbWriter: queue, currentUserId: "u-me", conversationSeals: remembered)
        return (ServedSignalStore(persistence: actor), actor, queue)
    }

    private func row(
        _ id: String, conversationId: String, isEncrypted: Bool, mode: String?, content: String = "bonjour"
    ) -> MessageRecord {
        var record = MessageRecordFactory.make(
            localId: id, conversationId: conversationId, senderId: "u-peer", content: content, state: .sent
        )
        record.serverId = id
        record.isEncrypted = isEncrypted
        record.encryptionMode = mode
        return record
    }

    private func seed(_ records: [MessageRecord], in queue: DatabaseQueue) async throws {
        try await queue.write { db in
            for record in records { try record.insert(db) }
        }
    }

    private func fetch(_ id: String, in queue: DatabaseQueue) async throws -> MessageRecord? {
        try await queue.read { db in try MessageRecord.fetchOne(db, key: id) }
    }

    private func emojis(_ id: String, in queue: DatabaseQueue) async throws -> [String] {
        let record = try await fetch(id, in: queue)
        return try record?.reactionsJson.map { try JSONDecoder().decode([MeeshyReaction].self, from: $0) }?.map(\.emoji) ?? []
    }

    private func announceReaction(_ store: ServedSignalStore, on id: String, emoji: String = "🔥") async throws {
        try await store.appendReaction(
            localId: id, reactionId: "forged_\(id)", messageId: id, participantId: "p-peer", emoji: emoji, ownerUserId: "u-peer"
        )
    }

    // MARK: - reaction:added

    func test_reactionAdded_onAnEndToEndRow_writesNothing() async throws {
        let (store, _, queue) = try makeStore()
        try await seed([row("m1", conversationId: sealedConversation, isEncrypted: true, mode: "e2ee", content: "[Encrypted]")], in: queue)

        try await announceReaction(store, on: "m1")

        let written = try await emojis("m1", in: queue)
        XCTAssertEqual(written, [])
    }

    func test_reactionAdded_onAnEncryptedRowWithoutMode_writesNothing() async throws {
        let (store, _, queue) = try makeStore()
        try await seed([row("m1", conversationId: clearConversation, isEncrypted: true, mode: nil)], in: queue)

        try await announceReaction(store, on: "m1")

        let written = try await emojis("m1", in: queue)
        XCTAssertEqual(written, [])
    }

    func test_reactionAdded_onAServerReadableRow_isWritten() async throws {
        let (store, _, queue) = try makeStore()
        try await seed([
            row("m-server", conversationId: clearConversation, isEncrypted: true, mode: "server"),
            row("m-hybrid", conversationId: clearConversation, isEncrypted: true, mode: "hybrid"),
            row("m-clear", conversationId: clearConversation, isEncrypted: false, mode: nil),
        ], in: queue)

        try await announceReaction(store, on: "m-server")
        try await announceReaction(store, on: "m-hybrid")
        try await announceReaction(store, on: "m-clear")

        let server = try await emojis("m-server", in: queue)
        let hybrid = try await emojis("m-hybrid", in: queue)
        let clear = try await emojis("m-clear", in: queue)
        XCTAssertEqual(server, ["🔥"])
        XCTAssertEqual(hybrid, ["🔥"])
        XCTAssertEqual(clear, ["🔥"])
    }

    func test_reactionAdded_onAClearRowOfARememberedEndToEndConversation_writesNothing() async throws {
        let sealed = sealedConversation
        let (store, _, queue) = try makeStore(remembered: { $0 == sealed })
        try await seed([
            row("m-before", conversationId: sealedConversation, isEncrypted: false, mode: nil),
            row("m-elsewhere", conversationId: clearConversation, isEncrypted: false, mode: nil),
        ], in: queue)

        try await announceReaction(store, on: "m-before")
        try await announceReaction(store, on: "m-elsewhere")

        let before = try await emojis("m-before", in: queue)
        let elsewhere = try await emojis("m-elsewhere", in: queue)
        XCTAssertEqual(before, [], "écrit avant l'activation, le message reçoit ses gestes par les signaux")
        XCTAssertEqual(elsewhere, ["🔥"], "une autre conversation reste lisible par le serveur")
    }

    func test_reactionAdded_onAClearRow_whenTheStoreAlreadyHoldsAnEndToEndRowOfTheConversation_writesNothing() async throws {
        let (store, _, queue) = try makeStore()
        try await seed([
            row("m-before", conversationId: sealedConversation, isEncrypted: false, mode: nil),
            row("m-after", conversationId: sealedConversation, isEncrypted: true, mode: "e2ee", content: "[Encrypted]"),
        ], in: queue)

        try await announceReaction(store, on: "m-before")

        let written = try await emojis("m-before", in: queue)
        XCTAssertEqual(written, [])
    }

    func test_reactionAdded_beforeItsEndToEndRowArrives_isDroppedWhenTheRowLands() async throws {
        let (store, actor, queue) = try makeStore()

        try await announceReaction(store, on: "srv_late")
        try await actor.upsertFromAPIMessages([page("srv_late", conversationId: sealedConversation, mode: "e2ee")])

        let written = try await emojis("srv_late", in: queue)
        XCTAssertEqual(written, [])
    }

    func test_reactionAdded_beforeItsServerReadableRowArrives_isAppliedWhenTheRowLands() async throws {
        let (store, actor, queue) = try makeStore()

        try await announceReaction(store, on: "srv_late")
        try await actor.upsertFromAPIMessages([page("srv_late", conversationId: clearConversation, mode: "server")])

        let written = try await emojis("srv_late", in: queue)
        XCTAssertEqual(written, ["🔥"])
    }

    // MARK: - reaction:removed

    func test_reactionRemoved_onAnEndToEndRow_keepsTheAuthenticatedReaction() async throws {
        let (store, actor, queue) = try makeStore()
        try await seed([row("m1", conversationId: sealedConversation, isEncrypted: true, mode: "e2ee", content: "[Encrypted]")], in: queue)
        try await actor.appendReaction(
            localId: "m1", reactionId: "sig_1", messageId: "m1", participantId: nil, emoji: "👍", ownerUserId: "u-peer"
        )

        try await store.removeReaction(
            localId: "m1", emoji: "👍", participantId: nil, ownerUserId: "u-peer", aggregateCount: 0, aggregateParticipantIds: []
        )

        let written = try await emojis("m1", in: queue)
        XCTAssertEqual(written, ["👍"], "le signal authentifié a écrit, l'annonce en clair ne le retire pas")
    }

    func test_reactionRemoved_onAServerReadableRow_removes() async throws {
        let (store, actor, queue) = try makeStore()
        try await seed([row("m1", conversationId: clearConversation, isEncrypted: true, mode: "server")], in: queue)
        try await actor.appendReaction(
            localId: "m1", reactionId: "r1", messageId: "m1", participantId: nil, emoji: "👍", ownerUserId: "u-peer"
        )

        try await store.removeReaction(
            localId: "m1", emoji: "👍", participantId: nil, ownerUserId: "u-peer", aggregateCount: 0, aggregateParticipantIds: []
        )

        let written = try await emojis("m1", in: queue)
        XCTAssertEqual(written, [])
    }

    // MARK: - message:pinned / message:unpinned

    func test_pinned_onAnEndToEndRow_writesNothing() async throws {
        let (store, _, queue) = try makeStore()
        try await seed([row("m1", conversationId: sealedConversation, isEncrypted: true, mode: "e2ee", content: "[Encrypted]")], in: queue)

        try await store.updatePinned(localId: "m1", pinnedAt: Date(), pinnedBy: "u-forge")

        let record = try await fetch("m1", in: queue)
        XCTAssertNil(record?.pinnedAt)
        XCTAssertNil(record?.pinnedBy)
    }

    func test_unpinned_onAnEndToEndRow_keepsTheAuthenticatedPin() async throws {
        let (store, actor, queue) = try makeStore()
        try await seed([row("m1", conversationId: sealedConversation, isEncrypted: true, mode: "e2ee", content: "[Encrypted]")], in: queue)
        try await actor.updatePinned(localId: "m1", pinnedAt: Date(), pinnedBy: "u-peer")

        try await store.updatePinned(localId: "m1", pinnedAt: nil, pinnedBy: nil)

        let record = try await fetch("m1", in: queue)
        XCTAssertNotNil(record?.pinnedAt, "l'épingle posée par un signal authentifié survit à l'annonce en clair")
        XCTAssertEqual(record?.pinnedBy, "u-peer")
    }

    func test_pinned_onAClearRowOfARememberedEndToEndConversation_writesNothing() async throws {
        let sealed = sealedConversation
        let (store, _, queue) = try makeStore(remembered: { $0 == sealed })
        try await seed([row("m-before", conversationId: sealedConversation, isEncrypted: false, mode: nil)], in: queue)

        try await store.updatePinned(localId: "m-before", pinnedAt: Date(), pinnedBy: "u-forge")

        let record = try await fetch("m-before", in: queue)
        XCTAssertNil(record?.pinnedAt)
    }

    func test_pinnedThenUnpinned_onAServerReadableRow_areWritten() async throws {
        let (store, _, queue) = try makeStore()
        try await seed([row("m1", conversationId: clearConversation, isEncrypted: true, mode: "server")], in: queue)

        try await store.updatePinned(localId: "m1", pinnedAt: Date(), pinnedBy: "u-peer")
        let pinned = try await fetch("m1", in: queue)
        XCTAssertNotNil(pinned?.pinnedAt)
        XCTAssertEqual(pinned?.pinnedBy, "u-peer")

        try await store.updatePinned(localId: "m1", pinnedAt: nil, pinnedBy: nil)
        let unpinned = try await fetch("m1", in: queue)
        XCTAssertNil(unpinned?.pinnedAt)
    }

    // MARK: - Page servie

    func test_firstServedPage_ofAnEndToEndMessage_plantsNoReaction() async throws {
        let (_, actor, queue) = try makeStore()

        try await actor.upsertFromAPIMessages([
            page("srv_1", conversationId: sealedConversation, mode: "e2ee", reactionSummary: #"{"🔥":3}"#)
        ])

        let record = try await fetch("srv_1", in: queue)
        XCTAssertNotNil(record)
        XCTAssertNil(record?.reactionsJson)
        XCTAssertEqual(record?.reactionCount, 0)
    }

    func test_firstServedPage_ofAServerReadableMessage_keepsItsReactions() async throws {
        let (_, actor, queue) = try makeStore()

        try await actor.upsertFromAPIMessages([
            page("srv_1", conversationId: clearConversation, mode: "server", reactionSummary: #"{"🔥":3}"#)
        ])

        let record = try await fetch("srv_1", in: queue)
        XCTAssertNotNil(record?.reactionsJson)
        XCTAssertGreaterThan(record?.reactionCount ?? 0, 0)
    }

    func test_servedPage_keepsTheLocalReactionsOfAClearMessageWrittenBeforeActivation() async throws {
        let sealed = sealedConversation
        let (_, actor, queue) = try makeStore(remembered: { $0 == sealed })
        try await seed([row("srv_old", conversationId: sealedConversation, isEncrypted: false, mode: nil)], in: queue)
        try await actor.appendReaction(
            localId: "srv_old", reactionId: "sig_1", messageId: "srv_old", participantId: nil, emoji: "👍", ownerUserId: "u-peer"
        )

        try await actor.upsertFromAPIMessages([clearPage("srv_old", conversationId: sealedConversation)])

        let written = try await emojis("srv_old", in: queue)
        XCTAssertEqual(written, ["👍"], "la passerelle ne sait rien des signaux : sa page n'efface pas ce qu'ils ont écrit")
    }

    func test_servedPage_ofAClearConversation_stillOverwritesTheReactions() async throws {
        let (_, actor, queue) = try makeStore()
        try await seed([row("srv_old", conversationId: clearConversation, isEncrypted: false, mode: nil)], in: queue)
        try await actor.appendReaction(
            localId: "srv_old", reactionId: "r1", messageId: "srv_old", participantId: nil, emoji: "👍", ownerUserId: "u-peer"
        )

        try await actor.upsertFromAPIMessages([clearPage("srv_old", conversationId: clearConversation)])

        let written = try await emojis("srv_old", in: queue)
        XCTAssertEqual(written, [], "hors bout en bout, la passerelle fait foi")
    }

    // MARK: - Fixtures

    private func page(
        _ id: String, conversationId: String, mode: String, reactionSummary: String = "{}"
    ) throws -> APIMessage {
        try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: Data("""
        {"id":"\(id)","conversationId":"\(conversationId)","senderId":"u-peer","content":"","isEncrypted":true,
         "encryptionMode":"\(mode)","messageType":"text","messageSource":"user","reactionSummary":\(reactionSummary),
         "createdAt":"2026-12-18T12:00:00.000Z","updatedAt":"2026-12-18T12:05:00.000Z"}
        """.utf8))
    }

    private func clearPage(_ id: String, conversationId: String) throws -> APIMessage {
        try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: Data("""
        {"id":"\(id)","conversationId":"\(conversationId)","senderId":"u-peer","content":"bonjour","isEncrypted":false,
         "messageType":"text","messageSource":"user","reactions":[],
         "createdAt":"2026-12-18T12:00:00.000Z","updatedAt":"2026-12-18T12:05:00.000Z"}
        """.utf8))
    }
}
