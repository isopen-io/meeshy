import XCTest
import GRDB
@testable import MeeshySDK

/// #26651 — un push annonce UN message : l'app le lit depuis la fin du fil qu'elle détient, pas dans une fenêtre de
/// trente. La fenêtre reste le repli dès que la page ne prouve pas qu'elle a rapporté ce qui était annoncé.
final class PushedMessageSweepTests: XCTestCase {

    private static let conversationId = "conv_push"
    private let held = Date(timeIntervalSince1970: 1_748_736_000)

    private struct Bench {
        let engine: ConversationSyncEngine
        let service: MockMessageService
        let database: MessagePersistenceActor
    }

    private func makeBench(heldUpTo instant: Date?) async throws -> Bench {
        let cacheQueue = try DatabaseQueue()
        try AppDatabase.runMigrations(on: cacheQueue)
        let messageQueue = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: messageQueue)
        let database = MessagePersistenceActor(dbWriter: messageQueue)
        let service = MockMessageService()
        let engine = ConversationSyncEngine(
            cache: CacheCoordinator(messageSocket: MockMessageSocket(), socialSocket: MockSocialSocket(), db: cacheQueue),
            conversationService: MockConversationService(),
            messageService: service,
            messageSocket: MockMessageSocket(),
            socialSocket: MockSocialSocket(),
            api: MockAPIClient(),
            syncDelta: MockSyncDeltaMuet(),
            currentUserId: { "me" }
        )
        engine.threadSweepStore = ThreadSweepStore(persistence: { database })
        if let instant {
            try await database.upsertFromAPIMessages([try message("held", at: instant)])
            try await ConversationContiguity.extend(Self.conversationId, to: instant, on: database)
        }
        return Bench(engine: engine, service: service, database: database)
    }

    private func message(_ id: String, at instant: Date) throws -> APIMessage {
        let json = """
        {"id":"\(id)","conversationId":"\(Self.conversationId)","senderId":"other","content":"m","createdAt":"\(WireDate.string(from: instant))"}
        """
        return try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: Data(json.utf8))
    }

    private func page(_ messages: [APIMessage]) -> MessagesAPIResponse {
        MessagesAPIResponse(success: true, data: messages, pagination: nil, cursorPagination: nil, hasNewer: nil, meta: nil)
    }

    private func pushed(_ messageId: String, _ type: String) -> PushedMessage {
        PushedMessage(userInfo: ["messageId": messageId, "type": type])
    }

    private func heldIds(_ bench: Bench) throws -> Set<String> {
        Set(try bench.database.messages(for: Self.conversationId, limit: 100).compactMap(\.serverId))
    }

    func test_aPushedMessage_isReadAfterTheHeldThread_withoutTheRecentWindow() async throws {
        let bench = try await makeBench(heldUpTo: held)
        bench.service.listAfterResult = .success(page([try message("missed", at: held + 5), try message("pushed", at: held + 10)]))

        await bench.engine.ensureMessages(for: Self.conversationId, holding: "pushed")

        let start = try XCTUnwrap(bench.service.listAfterInstants.first)
        XCTAssertEqual(start.timeIntervalSince(held), -0.001, accuracy: 0.0005)
        XCTAssertEqual(bench.service.listAfterInstants.count, 1)
        XCTAssertEqual(bench.service.listCallCount, 0, "la fenêtre de trente ne se relit pas")
        XCTAssertEqual(try heldIds(bench), ["held", "missed", "pushed"])
        let watermark = try await ConversationContiguity.base(of: Self.conversationId, on: bench.database).watermark
        XCTAssertEqual(watermark, held + 10, "le push suivant repart de ce message")
    }

    /// #26650 — la socket a déjà livré et gravé ce message : son push n'a rien à lire. Un message qu'elle n'a pas livré,
    /// ou une réaction à celui qu'elle a livré, se lisent toujours.
    func test_aPushedMessageTheSocketAlreadyBrought_readsNothing_butAnythingElseIsRead() async throws {
        let bench = try await makeBench(heldUpTo: held)
        let delivered = SocketDeliveredMessages()
        delivered.note("held")

        for type in ["new_message", "message_reply", "user_mentioned"] {
            await pushed("held", type).bring(into: Self.conversationId, engine: bench.engine, delivered: delivered)
        }
        XCTAssertTrue(bench.service.listAfterInstants.isEmpty)
        XCTAssertEqual(bench.service.listCallCount, 0)

        await pushed("other", "new_message").bring(into: Self.conversationId, engine: bench.engine, delivered: delivered)
        XCTAssertEqual(bench.service.listAfterInstants.count, 1)
        await pushed("held", "message_reaction").bring(into: Self.conversationId, engine: bench.engine, delivered: delivered)
        await PushedMessage(userInfo: ["messageId": "held"])
            .bring(into: Self.conversationId, engine: bench.engine, delivered: delivered)
        XCTAssertEqual(bench.service.listAfterInstants.count, 3)
    }

    /// Une réaction ou une édition vise un message plus ancien que le curseur : la fenêtre est sa seule relecture.
    func test_aPushAboutAnOlderMessage_readsTheRecentWindowAsBefore() async throws {
        let bench = try await makeBench(heldUpTo: held)

        await bench.engine.ensureMessages(for: Self.conversationId, holding: "older")

        XCTAssertEqual(bench.service.listCallCount, 1)
    }

    func test_aThreadNeverHeld_readsTheRecentWindowOnly() async throws {
        let bench = try await makeBench(heldUpTo: nil)

        await bench.engine.ensureMessages(for: Self.conversationId, holding: "pushed")

        XCTAssertTrue(bench.service.listAfterInstants.isEmpty)
        XCTAssertEqual(bench.service.listCallCount, 1)
    }

    func test_aPushWithoutMessage_readsTheRecentWindowOnly() async throws {
        let bench = try await makeBench(heldUpTo: held)

        await bench.engine.ensureMessages(for: Self.conversationId, holding: nil)

        XCTAssertTrue(bench.service.listAfterInstants.isEmpty)
        XCTAssertEqual(bench.service.listCallCount, 1)
    }

    func test_anUnreachableGateway_isAskedOnce() async throws {
        let bench = try await makeBench(heldUpTo: held)
        bench.service.listAfterResult = .failure(URLError(.notConnectedToInternet))

        await bench.engine.ensureMessages(for: Self.conversationId, holding: "pushed")

        XCTAssertEqual(bench.service.listAfterInstants.count, 1)
        XCTAssertEqual(bench.service.listCallCount, 0)
    }

    func test_everyWindow_asksForTheReadersLanguagesOnly() async throws {
        let bench = try await makeBench(heldUpTo: held)
        let wanted = await ReaderPrism.requestedLanguages()

        await bench.engine.ensureMessages(for: Self.conversationId, holding: "pushed")
        await bench.engine.fetchOlderMessages(for: Self.conversationId, before: "held")

        XCTAssertNotNil(wanted)
        XCTAssertEqual(bench.service.requestedLanguages, [wanted, wanted, wanted])
    }
}
