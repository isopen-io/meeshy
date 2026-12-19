import XCTest
import MeeshySDK
@testable import Meeshy

/// #24171 — la fenêtre d'ouverture se lit au POSER du doigt, et ne se sert que tant qu'elle dit vrai.
@MainActor
final class ConversationOpeningWindowStoreTests: XCTestCase {

    private let ownerId = "000000000000000000000099"

    private final class Reads {
        var count: [String: Int] = [:]
    }

    private func makeWindow(_ conversationId: String, ownerId: String? = nil) -> ConversationOpeningWindow {
        let record = MessageStoreObservationHelper.makeRecord(
            localId: "m-\(conversationId)", conversationId: conversationId,
            senderId: "000000000000000000000002", content: "Bonjour",
            state: .delivered, createdAt: Date(timeIntervalSince1970: 1_000)
        )
        return ConversationOpeningWindow(ownerId: ownerId ?? self.ownerId, prism: ["fr"], records: [record], translations: [:])
    }

    private func makeSUT(
        capacity: Int = 8,
        locked: Set<String> = [],
        windowOwner: String? = nil,
        center: NotificationCenter = NotificationCenter()
    ) -> (sut: ConversationOpeningWindowStore, reads: Reads) {
        let reads = Reads()
        let sut = ConversationOpeningWindowStore(
            capacity: capacity,
            read: { [unowned self] id in
                reads.count[id, default: 0] += 1
                return self.makeWindow(id, ownerId: windowOwner)
            },
            isContentLocked: { locked.contains($0) },
            notificationCenter: center
        )
        return (sut, reads)
    }

    private func prepared(_ sut: ConversationOpeningWindowStore, _ id: String) async -> ConversationOpeningWindow? {
        sut.prepare(conversationId: id, encryptionMode: nil)
        _ = await MessageStoreObservationHelper.awaitCondition { sut.window(for: id, ownerId: self.ownerId) != nil }
        return sut.window(for: id, ownerId: ownerId)
    }

    func test_prepare_thenWindow_servesTheRecordsRead() async {
        let (sut, _) = makeSUT()

        let window = await prepared(sut, "c1")

        XCTAssertEqual(window?.records.map(\.localId), ["m-c1"])
    }

    /// Un lien profond prépare sa fenêtre au moment où il est routé, sans doigt posé avant : à l'ouverture,
    /// la lecture est encore en cours (`outcome=notPrepared atMs=110–170`, iPhone, #24171). L'ouverture
    /// l'attend au lieu de relire la base de son côté.
    func test_windowBeingRead_isAwaited_notMissed() async {
        let (sut, reads) = makeSUT()
        sut.prepare(conversationId: "c1", encryptionMode: nil)
        XCTAssertNil(sut.window(for: "c1", ownerId: ownerId), "la lecture n'a pas encore rendu")

        let window = await sut.awaitingWindow(for: "c1", ownerId: ownerId)

        XCTAssertEqual(window?.records.map(\.localId), ["m-c1"])
        XCTAssertEqual(reads.count["c1"], 1)
    }

    func test_nothingBeingRead_awaitsNothing() async {
        let (sut, reads) = makeSUT()

        let window = await sut.awaitingWindow(for: "c1", ownerId: ownerId)

        XCTAssertNil(window)
        XCTAssertNil(reads.count["c1"], "attendre ne déclenche aucune lecture")
    }

    func test_prepare_twice_readsOnce() async {
        let (sut, reads) = makeSUT()
        _ = await prepared(sut, "c1")

        sut.prepare(conversationId: "c1", encryptionMode: nil)
        _ = await MessageStoreObservationHelper.awaitCondition { (reads.count["c1"] ?? 0) > 1 }

        XCTAssertEqual(reads.count["c1"], 1, "une fenêtre déjà prête ne se relit pas")
    }

    func test_beyondCapacity_theLeastRecentlyServedLeavesFirst() async {
        let (sut, _) = makeSUT(capacity: 2)
        _ = await prepared(sut, "c1")
        _ = await prepared(sut, "c2")
        _ = sut.window(for: "c1", ownerId: ownerId)

        _ = await prepared(sut, "c3")

        XCTAssertNotNil(sut.window(for: "c1", ownerId: ownerId))
        XCTAssertNil(sut.window(for: "c2", ownerId: ownerId), "c2 est la moins récemment servie")
        XCTAssertNotNil(sut.window(for: "c3", ownerId: ownerId))
    }

    func test_aWriteToTheConversation_withdrawsItsWindow() async {
        let center = NotificationCenter()
        let (sut, _) = makeSUT(center: center)
        _ = await prepared(sut, "c1")

        center.post(name: .messageStoreShouldRefresh, object: nil, userInfo: ["conversationId": "c1"])
        _ = await MessageStoreObservationHelper.awaitCondition { sut.window(for: "c1", ownerId: self.ownerId) == nil }

        XCTAssertNil(sut.window(for: "c1", ownerId: ownerId))
    }

    func test_aWriteToAnotherConversation_keepsTheWindow() async {
        let center = NotificationCenter()
        let (sut, _) = makeSUT(center: center)
        _ = await prepared(sut, "c1")

        center.post(name: .messageStoreShouldRefresh, object: nil, userInfo: ["conversationId": "c2"])

        XCTAssertNotNil(sut.window(for: "c1", ownerId: ownerId))
    }

    func test_goingToBackground_purgesEveryWindow() async {
        let center = NotificationCenter()
        let (sut, _) = makeSUT(center: center)
        _ = await prepared(sut, "c1")

        center.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
        _ = await MessageStoreObservationHelper.awaitCondition { sut.window(for: "c1", ownerId: self.ownerId) == nil }

        XCTAssertNil(sut.window(for: "c1", ownerId: ownerId))
    }

    func test_lockedConversation_isNeverRead() async {
        let (sut, reads) = makeSUT(locked: ["c1"])

        sut.prepare(conversationId: "c1", encryptionMode: nil)
        _ = await MessageStoreObservationHelper.awaitCondition { (reads.count["c1"] ?? 0) > 0 }

        XCTAssertNil(reads.count["c1"], "le contenu d'une conversation verrouillée ne se lit pas avant le code")
    }

    func test_endToEndConversation_isNeverRead() async {
        let (sut, reads) = makeSUT()

        sut.prepare(conversationId: "c1", encryptionMode: "e2ee")
        sut.prepare(conversationId: "c2", encryptionMode: "hybrid")
        _ = await MessageStoreObservationHelper.awaitCondition { !reads.count.isEmpty }

        XCTAssertTrue(reads.count.isEmpty)
    }

    func test_anotherAccount_neverReadsTheWindow() async {
        let (sut, _) = makeSUT(windowOwner: "000000000000000000000077")
        sut.prepare(conversationId: "c1", encryptionMode: nil)
        _ = await MessageStoreObservationHelper.awaitCondition {
            sut.window(for: "c1", ownerId: "000000000000000000000077") != nil
        }

        XCTAssertNil(sut.window(for: "c1", ownerId: ownerId))
    }

    func test_purgeDuringARead_dropsTheLateWindow() async {
        let (sut, reads) = makeSUT()

        sut.prepare(conversationId: "c1", encryptionMode: nil)
        sut.purge()
        _ = await MessageStoreObservationHelper.awaitCondition { (reads.count["c1"] ?? 0) > 0 }
        _ = await MessageStoreObservationHelper.awaitCondition { sut.window(for: "c1", ownerId: self.ownerId) != nil }

        XCTAssertNil(sut.window(for: "c1", ownerId: ownerId), "une lecture partie avant la purge ne repose rien")
    }
}
