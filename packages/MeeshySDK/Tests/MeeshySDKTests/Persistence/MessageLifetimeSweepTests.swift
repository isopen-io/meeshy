import XCTest
import GRDB
@testable import MeeshySDK

/// #26334 — au bout de sa durée de vie, un message quitte la base de l'appareil,
/// réseau ou pas, sans rien laisser de lui.
final class MessageLifetimeSweepTests: XCTestCase {

    private static let conversationId = "c-awa"
    private static let now = Date(timeIntervalSince1970: 1_798_000_000)
    private static let hour: TimeInterval = 3_600

    private func makeSUT() throws -> (store: MessageLifetimeStore, actor: MessagePersistenceActor, queue: DatabaseQueue) {
        let queue = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: queue)
        let actor = MessagePersistenceActor(dbWriter: queue, currentUserId: "u-lecteur")
        return (MessageLifetimeStore(persistence: actor), actor, queue)
    }

    /// Un message d'une heure de vie ; `endsIn` : son échéance commune, comptée d'ici.
    private func row(
        _ id: String, in conversation: String = conversationId, seconds: Int? = 3_600, endsIn delay: TimeInterval? = nil
    ) -> MessageRecord {
        var row = MessageRecordFactory.make(localId: id, conversationId: conversation, senderId: "u-awa", state: .sent)
        row.serverId = id
        row.lifetimeSeconds = seconds
        row.lifetimeEndsAt = delay.map { Self.now.addingTimeInterval($0) }
        return row
    }

    private func seed(_ rows: [MessageRecord], in queue: DatabaseQueue) async throws {
        try await queue.write { db in
            for row in rows { try row.insert(db) }
        }
    }

    private func held(in queue: DatabaseQueue) async throws -> [String] {
        try await queue.read { db in try String.fetchAll(db, sql: "SELECT localId FROM messages ORDER BY localId") }
    }

    // MARK: - Le départ

    func test_sweep_atTheDeadline_removesTheMessageAndNoOther() async throws {
        let (store, _, queue) = try makeSUT()
        try await seed([row("m-echu", endsIn: 0), row("m-vivant", endsIn: 1), row("m-ancien", seconds: nil)], in: queue)

        let departed = try await store.sweep(now: Self.now)

        XCTAssertEqual(departed, [DepartedMessage(localId: "m-echu", serverId: "m-echu", conversationId: Self.conversationId)])
        let left = try await held(in: queue)
        XCTAssertEqual(left, ["m-ancien", "m-vivant"])
    }

    /// Une date tue veut dire « en attente » ou « tu n'as pas à le savoir » : mon message ne part que sur la date servie.
    func test_sweep_myMessageWithoutAServedDate_staysEvenOnceReceived() async throws {
        let (store, _, queue) = try makeSUT()
        var received = row("m-recu")
        received.deliveredToAllAt = Self.now.addingTimeInterval(-2 * Self.hour)
        try await seed([received, row("m-attendu"), row("m-date", endsIn: 0)], in: queue)

        let departed = try await store.sweep(now: Self.now)

        XCTAssertEqual(departed.map(\.localId), ["m-date"])
        let left = try await held(in: queue)
        XCTAssertEqual(left, ["m-attendu", "m-recu"])
    }

    func test_sweep_aMessageAlreadyWithdrawn_leavesNoRowBehind() async throws {
        let (store, _, queue) = try makeSUT()
        var withdrawn = row("m-retire", endsIn: -1)
        withdrawn.deletedAt = Self.now.addingTimeInterval(-60)
        try await seed([withdrawn], in: queue)

        try await store.sweep(now: Self.now)

        let left = try await held(in: queue)
        XCTAssertEqual(left, [])
    }

    func test_sweep_moreThanOneBatch_leavesTheRestDueForTheNextPass() async throws {
        let (store, _, queue) = try makeSUT()
        try await seed((0...MessageLifetimeStore.batch).map { row("m-\($0)", endsIn: -1) }, in: queue)

        let first = try await store.sweep(now: Self.now)
        let due = try await store.nextDeadline()
        let second = try await store.sweep(now: Self.now)

        XCTAssertEqual(first.count, MessageLifetimeStore.batch)
        XCTAssertEqual(due, Self.now.addingTimeInterval(-1), "le reste est encore dû")
        XCTAssertEqual(second.count, 1)
        let left = try await held(in: queue)
        XCTAssertEqual(left, [])
    }

    func test_sweep_takesTheTranslationsAndTheSearchIndexWithTheMessage() async throws {
        let (store, actor, queue) = try makeSUT()
        var spoken = row("m-echu", endsIn: 0)
        spoken.content = "rendezvous"
        try await seed([spoken, row("m-vivant", endsIn: 60)], in: queue)
        try await MessageEnrichmentWriter.save(["m-echu", "m-vivant"].map { id in
            TranslationData(id: "t-\(id)", messageId: id, sourceLanguage: "en", targetLanguage: "fr",
                            translatedContent: "traduit", translationModel: "nllb")
        }, into: actor)

        try await store.sweep(now: Self.now)

        let translated = try await queue.read { db in try TranslationRecord.fetchAll(db).map(\.messageLocalId) }
        XCTAssertEqual(translated, ["m-vivant"])
        let found = try await queue.read { db in
            try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM messages_fts WHERE messages_fts MATCH 'rendezvous'")
        }
        XCTAssertEqual(found, 0)
    }

    /// L'échéance vient de la passerelle : elle ne peut pas faire vider le coffre,
    /// seule copie d'un clair chiffré de bout en bout (#13060, #13103).
    func test_sweep_anEncryptedMessage_leavesItsPlaintextInTheVault() async throws {
        let (store, actor, queue) = try makeSUT()
        var sealed = row("m-chiffre", endsIn: 0)
        sealed.isEncrypted = true
        sealed.encryptionMode = "e2ee"
        try await seed([sealed], in: queue)

        try await store.sweep(now: Self.now)

        let left = try await held(in: queue)
        XCTAssertEqual(left, [])
        let toErase = try await actor.plaintextErasures.pending()
        XCTAssertEqual(toErase, [])
    }

    // MARK: - Le fil ouvert

    func test_sweep_tellsEachThreadWhichMessagesLeft() async throws {
        let (store, _, queue) = try makeSUT()
        var sentFromHere = row("cid-2", in: "c-bob", endsIn: 0)
        sentFromHere.serverId = "m-2"
        try await seed([row("m-1", endsIn: 0), sentFromHere, row("m-3", in: "c-bob", endsIn: 60)], in: queue)
        let told = expectation(description: "le fil de Bob apprend qui est parti")
        let observer = NotificationCenter.default.addObserver(
            forName: .messageStoreShouldRefresh, object: nil, queue: .main
        ) { notification in
            guard (notification.userInfo?["conversationId"] as? String) == "c-bob",
                  (notification.userInfo?["departedIds"] as? Set<String>) == ["cid-2", "m-2"] else { return }
            told.fulfill()
        }
        defer { NotificationCenter.default.removeObserver(observer) }

        try await store.sweep(now: Self.now)

        await fulfillment(of: [told], timeout: 1.0)
    }

    // MARK: - Le prochain réveil

    func test_nextDeadline_isTheNearestKnownDate_neverAnEstimate() async throws {
        let (store, _, queue) = try makeSUT()
        var mine = row("m-mien")
        mine.deliveredToAllAt = Self.now.addingTimeInterval(-Self.hour + 120)
        try await seed([row("m-servi", endsIn: 300), mine, row("m-attendu")], in: queue)

        let served = try await store.nextDeadline()
        XCTAssertEqual(served, Self.now.addingTimeInterval(300))

        try await seed([row("m-proche", endsIn: 30)], in: queue)
        let nearest = try await store.nextDeadline()
        XCTAssertEqual(nearest, Self.now.addingTimeInterval(30))
    }

    func test_nextDeadline_withoutAnyLifetime_isNil() async throws {
        let (store, _, queue) = try makeSUT()
        var flame = row("m-flamme", seconds: nil)
        flame.expiresAt = Self.now.addingTimeInterval(60)
        try await seed([flame, row("m-attendu")], in: queue)

        let deadline = try await store.nextDeadline()

        XCTAssertNil(deadline)
    }
}
