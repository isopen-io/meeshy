import XCTest
import GRDB
@testable import Meeshy
import MeeshySDK

/// #24171 — la fenêtre d'ouverture se lisait en repassant par le fil principal entre chaque étape (base, cache
/// de traductions, conversion), et le fil principal, occupé à bâtir l'écran de la conversation, ne la rendait
/// qu'une fois l'écran bâti (`perf:ios.conversation.seed outcome=served atMs=167–184` sur l'iPhone). Elle se lit
/// désormais d'un bout à l'autre hors du fil principal : elle aboutit même quand celui-ci est bloqué.
final class ConversationOpeningWindowReaderTests: XCTestCase {

    private final class Box: @unchecked Sendable {
        var window: ConversationOpeningWindow?
    }

    private let conversationId = "000000000000000000000081"
    private let ownerId = "000000000000000000000099"

    private func makePersistence(messages count: Int) throws -> MessagePersistenceActor {
        let pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
        let conversationId = conversationId
        let base = Date().addingTimeInterval(-3_600)
        let records = MainActor.assumeIsolated {
            (0..<count).map { i in
                MessageStoreObservationHelper.makeRecord(
                    localId: "read-\(i)", conversationId: conversationId,
                    senderId: "000000000000000000000002", content: "message \(i)",
                    state: .delivered, createdAt: base.addingTimeInterval(TimeInterval(i))
                )
            }
        }
        try pool.write { db in for record in records { try record.insert(db) } }
        return MessagePersistenceActor(dbWriter: pool)
    }

    func test_read_completesWhileTheMainThreadIsBlocked() throws {
        let persistence = try makePersistence(messages: 3)
        let (conversationId, ownerId) = (conversationId, ownerId)
        let box = Box()
        let done = DispatchSemaphore(value: 0)

        Task.detached {
            box.window = await ConversationOpeningWindowReader.read(
                conversationId: conversationId, ownerId: ownerId, prism: ["fr"],
                persistence: persistence, windowSize: 30
            )
            done.signal()
        }

        XCTAssertEqual(done.wait(timeout: .now() + 5), .success, "la lecture ne doit attendre aucun tour du fil principal")
        XCTAssertEqual(box.window?.records.map(\.localId), ["read-0", "read-1", "read-2"])
        XCTAssertEqual(box.window?.domain.map(\.localId), ["read-0", "read-1", "read-2"], "les messages sont convertis pendant la lecture")
        XCTAssertEqual(box.window?.ownerId, ownerId)
        XCTAssertEqual(box.window?.prism, ["fr"])
    }

    func test_read_emptyConversation_rendersNoWindow() throws {
        let persistence = try makePersistence(messages: 0)
        let (conversationId, ownerId) = (conversationId, ownerId)
        let box = Box()
        let done = DispatchSemaphore(value: 0)

        Task.detached {
            box.window = await ConversationOpeningWindowReader.read(
                conversationId: conversationId, ownerId: ownerId, prism: ["fr"],
                persistence: persistence, windowSize: 30
            )
            done.signal()
        }

        XCTAssertEqual(done.wait(timeout: .now() + 5), .success)
        XCTAssertNil(box.window)
    }
}
