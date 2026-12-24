import XCTest
import GRDB
@testable import Meeshy
@testable import MeeshySDK

/// #26334 — **au bout de sa durée de vie, un message quitte le fil ouvert.** La relecture temps réel fusionne : sans le
/// retrait nommé par la base, elle garderait une ligne qui n'y est plus.
@MainActor
final class MessageStoreLifetimeTests: XCTestCase {

    private let conversationId = "conv-lifetime"

    private func record(
        _ id: String, at offset: TimeInterval, serverId: String? = nil, endsIn remaining: TimeInterval? = nil
    ) -> MessageRecord {
        var record = MessageStoreObservationHelper.makeRecord(
            localId: id, conversationId: conversationId, createdAt: Date().addingTimeInterval(offset - 7_200)
        )
        record.serverId = serverId
        record.lifetime = remaining.flatMap { ServedMessageLifetime(seconds: 3_600, endsAt: Date().addingTimeInterval($0)) }
        return record
    }

    private func makeSUT() throws -> (store: MessageStore, persistence: MessagePersistenceActor) {
        let persistence = MessagePersistenceActor(dbWriter: try MessageStoreObservationHelper.makeInMemoryDatabase())
        return (MessageStore(conversationId: conversationId, persistence: persistence), persistence)
    }

    func test_withdraw_takesTheNamedRowsOut_byEitherIdentifier() throws {
        let (store, _) = try makeSUT()
        store.apply(records: [record("cid-1", at: 0, serverId: "m-1"), record("m-2", at: 10), record("m-3", at: 20)])

        store.withdraw(["m-1", "m-2"])

        XCTAssertEqual(store.messages.map(\.localId), ["m-3"])
        XCTAssertEqual(store.departedIds, ["m-1", "m-2"])
    }

    /// La base nomme ce qu'un balayage retire ; le fil ouvert, lui, n'a encore rien vu passer.
    func test_sweep_emptiesTheOpenThread_evenOfItsOldestRow() async throws {
        let (store, persistence) = try makeSUT()
        let rows = [record("m-old", at: 0, endsIn: 60), record("m-kept", at: 10)]
        for row in rows { try await MessageStoreObservationHelper.insertRecord(row, into: persistence) }
        store.apply(records: rows)
        store.startObserving()
        XCTAssertEqual(store.messages.map(\.localId), ["m-old", "m-kept"])

        try await MessageLifetimeStore(persistence: persistence).sweep(now: Date().addingTimeInterval(120))

        let left = await MessageStoreObservationHelper.awaitCondition { store.messages.map(\.localId) == ["m-kept"] }
        XCTAssertTrue(left, "au fil : \(store.messages.map(\.localId))")
        store.stopObserving()
    }

    /// L'écran ouvert avant le balayage : la ligne échue ne paraît pas, et le fil sait qu'elle est partie.
    func test_apply_aRowPastItsEnd_neverShows_andIsKnownAsDeparted() throws {
        let (store, _) = try makeSUT()

        store.apply(records: [record("cid-1", at: 0, serverId: "m-1", endsIn: -1), record("m-2", at: 10, endsIn: 60)])

        XCTAssertEqual(store.messages.map(\.localId), ["m-2"])
        XCTAssertEqual(store.departedIds, ["cid-1", "m-1"])
    }
}
