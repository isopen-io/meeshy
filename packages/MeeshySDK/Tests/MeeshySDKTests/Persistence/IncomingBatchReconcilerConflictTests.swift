import XCTest
import GRDB
@testable import MeeshySDK

/// **Un conflit de `localId` ne jette plus le lot entier** (#24189).
///
/// Journal de recette : « reconcileBatchSync dropped 150 message(s) … UNIQUE
/// constraint failed: messages.localId ». Une ligne déjà en base sous l'id serveur
/// (écrite par un autre chemin, sans entrée `pending_ids`) faisait échouer
/// l'insertion, et la transaction emportait les 149 autres.
final class IncomingBatchReconcilerConflictTests: XCTestCase {

    private static let conversationId = "6ab16c0b67c87be0efa24189"

    private func message(_ id: String, content: String = "bonjour") -> MessagePersistenceActor.IncomingMessageData {
        MessagePersistenceActor.IncomingMessageData(
            id: id,
            conversationId: Self.conversationId,
            senderId: "6a9e11d7c2b84f0193ac55e1",
            content: content,
            createdAt: Date(timeIntervalSince1970: 1_790_000_000),
            computedState: .delivered
        )
    }

    private func database() throws -> DatabaseQueue {
        let dbQueue = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: dbQueue)
        return dbQueue
    }

    func test_aRowAlreadyStoredUnderItsServerId_isUpdated_andTheRestOfTheBatchIsWritten() throws {
        let dbQueue = try database()
        _ = try dbQueue.write { db in try IncomingBatchReconciler.reconcile([message("6ab37099918d1dc340024189", content: "avant")], readBy: nil, in: db) }

        let changed = try dbQueue.write { db in
            try IncomingBatchReconciler.reconcile([
                message("6ab37099918d1dc340024189", content: "après"),
                message("6ab37099918d1dc340024190"),
            ], readBy: nil, in: db)
        }

        XCTAssertEqual(changed, [Self.conversationId])
        let rows = try dbQueue.read { db in try MessageRecord.fetchAll(db) }
        XCTAssertEqual(Set(rows.map(\.localId)), ["6ab37099918d1dc340024189", "6ab37099918d1dc340024190"])
        XCTAssertEqual(rows.first { $0.localId == "6ab37099918d1dc340024189" }?.content, "après")
    }

    func test_theSameMessageTwiceInOneBatch_isWrittenOnce() throws {
        let dbQueue = try database()

        try dbQueue.write { db in
            _ = try IncomingBatchReconciler.reconcile([
                message("6ab37099918d1dc340024191"),
                message("6ab37099918d1dc340024191"),
            ], readBy: nil, in: db)
        }

        let count = try dbQueue.read { db in try MessageRecord.fetchCount(db) }
        XCTAssertEqual(count, 1)
    }
}
