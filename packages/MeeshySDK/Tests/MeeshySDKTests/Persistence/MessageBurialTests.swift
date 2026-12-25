import XCTest
import GRDB
@testable import MeeshySDK

/// **Un message supprimé pour tous reste supprimé** (#26403), quelle que soit la charge servie qui l'ignore encore.
final class MessageBurialTests: XCTestCase {

    private static let id = "6ad1d2e3f4a5b6c7d8e9f002"

    private func makeActor() throws -> (MessagePersistenceActor, DatabaseQueue) {
        let db = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: db)
        return (MessagePersistenceActor(dbWriter: db), db)
    }

    private func served(_ id: String = MessageBurialTests.id, deletedAt: String? = nil) throws -> APIMessage {
        var json: [String: Any] = [
            "id": id, "conversationId": "conv", "senderId": "sender_1", "content": "SECRET",
            "createdAt": "2026-12-25T08:00:00.000Z", "updatedAt": "2026-12-25T08:00:00.000Z",
            "translations": [["id": "t-\(id)", "messageId": id, "sourceLanguage": "fr", "targetLanguage": "en", "translatedContent": "SECRET-EN"]],
        ]
        json["deletedAt"] = deletedAt
        return try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: JSONSerialization.data(withJSONObject: json))
    }

    private func row(_ db: DatabaseQueue) throws -> MessageRecord {
        try XCTUnwrap(try db.read { try MessageRecord.fetchOne($0, key: Self.id) })
    }

    private func assertDeleted(_ db: DatabaseQueue, file: StaticString = #filePath, line: UInt = #line) throws {
        let row = try row(db)
        XCTAssertNotNil(row.deletedAt, file: file, line: line)
        XCTAssertNil(row.content, file: file, line: line)
        XCTAssertEqual(try db.read { try TranslationRecord.fetchCount($0) }, 0, file: file, line: line)
    }

    private func deleted() async throws -> (MessagePersistenceActor, DatabaseQueue) {
        let (actor, db) = try makeActor()
        try await actor.upsertFromAPIMessages([try served()])
        try await actor.markDeleted(localId: Self.id, deletedAt: Date())
        return (actor, db)
    }

    func test_aPayloadOlderThanTheDeletion_bringsNothingBack() async throws {
        let (actor, db) = try await deleted()

        try await actor.upsertFromAPIMessages([try served()])

        try assertDeleted(db)
    }

    func test_aLateEditAndALateBatch_bringNothingBack() async throws {
        let (actor, db) = try await deleted()

        try await actor.markEdited(localId: Self.id, newContent: "SECRET", editedAt: Date().addingTimeInterval(60))
        _ = try await db.write { db in
            try IncomingBatchReconciler.reconcile([MessagePersistenceActor.IncomingMessageData(
                id: Self.id, conversationId: "conv", senderId: "sender_1", content: "SECRET", createdAt: Date(), computedState: .delivered
            )], in: db)
        }

        try assertDeleted(db)
    }

    func test_theEchoOfASend_bringsNothingBack() async throws {
        let (actor, db) = try await deleted()

        try await actor.updateServerAckedFields(
            localId: Self.id, content: "SECRET", attachmentsJson: nil, reactionsJson: nil, pinnedAt: nil, pinnedBy: nil,
            isEdited: false, editedAt: nil, deletedAt: nil, deliveredCount: 1, readCount: 0,
            deliveredToAllAt: nil, readByAllAt: nil, updatedAt: Date()
        )

        try assertDeleted(db)
    }

    func test_aDeletionTheServerNeverAccepted_isCaughtUp_andAnAcceptedOneIsNot() async throws {
        for accepted in [false, true] {
            let (actor, db) = try makeActor()
            try await actor.upsertFromAPIMessages([try served()])
            try await actor.markDeletedAwaitingConfirmation(localId: Self.id, deletedAt: Date())
            if accepted { try await actor.confirmDeletion(localId: Self.id) }

            try await actor.upsertFromAPIMessages([try served()])

            XCTAssertEqual(try row(db).content, accepted ? nil : "SECRET")
            XCTAssertEqual(try row(db).deletedAt == nil, !accepted)
        }
    }

    func test_onceCaughtUp_aLaterDeletionHolds() async throws {
        let (actor, db) = try makeActor()
        try await actor.upsertFromAPIMessages([try served()])
        try await actor.markDeletedAwaitingConfirmation(localId: Self.id, deletedAt: Date())
        try await actor.upsertFromAPIMessages([try served()])
        try await actor.markDeleted(localId: Self.id, deletedAt: Date())

        try await actor.upsertFromAPIMessages([try served()])

        try assertDeleted(db)
    }

    func test_markUndeleted_letsTheServedTextBack() async throws {
        let (actor, db) = try await deleted()
        try await actor.markUndeleted(localId: Self.id)

        try await actor.upsertFromAPIMessages([try served()])

        XCTAssertEqual(try row(db).content, "SECRET")
        XCTAssertNil(try row(db).deletedAt)
    }

    func test_buriedIds_nameTheDeletedOnes_evenWithoutTheirRow() async throws {
        let (actor, _) = try await deleted()
        try await actor.upsertFromAPIMessages([try served("alive"), try served("asked")])
        try await actor.markDeletedAwaitingConfirmation(localId: "asked", deletedAt: Date())
        try await actor.markDeleted(localId: "never_seen", deletedAt: Date())

        let buried = try await actor.plaintextErasures.buried(among: [Self.id, "alive", "asked", "never_seen", "unknown"])

        XCTAssertEqual(buried, [Self.id, "never_seen"])
    }
}
