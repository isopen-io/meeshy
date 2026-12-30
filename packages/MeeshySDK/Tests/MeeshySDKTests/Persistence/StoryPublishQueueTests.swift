import XCTest
import Combine
@testable import MeeshySDK

/// Tests for `StoryPublishQueue` (SOTA audit Pilier 22). The queue is a
/// singleton actor, so tests share state — each test starts with `clearAll()`
/// and avoids relying on disk state by overriding the publish handler.
final class StoryPublishQueueTests: XCTestCase {

    private var queue: StoryPublishQueue!
    private var tempDir: URL!

    override func setUp() async throws {
        try await super.setUp()
        tempDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("StoryPublishQueueTests-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)
        queue = StoryPublishQueue.shared
        await queue._testResetPublishHandler()
        await queue.clearAll()
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: tempDir)
        await queue.clearAll()
        try await super.tearDown()
    }

    // MARK: - E10 : cleanup des copies média aux dispositions terminales

    func test_processNext_success_removesLocalMediaAndEmptyParentDir() async throws {
        let published = PublishedIds()
        await queue.setPublishHandler { item in
            await published.append(item.id)
            return "server-ok"
        }

        let mediaDir = tempDir.appendingPathComponent("pending_e10", isDirectory: true)
        try FileManager.default.createDirectory(at: mediaDir, withIntermediateDirectories: true)
        let mediaFile = mediaDir.appendingPathComponent("clip.mp4")
        try Data([0x01]).write(to: mediaFile)

        let item = makeItem(visibility: "PUBLIC", mediaReferences: [
            StoryMediaReference(elementId: "e1", mediaType: "video", localFilePath: mediaFile.path),
        ])
        await queue.enqueue(item)
        await queue.processNext()

        XCTAssertFalse(FileManager.default.fileExists(atPath: mediaFile.path),
                       "A successfully drained item must remove its local media copies")
        XCTAssertFalse(FileManager.default.fileExists(atPath: mediaDir.path),
                       "The per-story directory is removed once empty")
    }

    func test_processNext_retryableFailure_keepsLocalMedia() async throws {
        await queue.setPublishHandler { _ in
            throw URLError(.notConnectedToInternet)
        }

        let mediaDir = tempDir.appendingPathComponent("pending_retry", isDirectory: true)
        try FileManager.default.createDirectory(at: mediaDir, withIntermediateDirectories: true)
        let mediaFile = mediaDir.appendingPathComponent("clip.mp4")
        try Data([0x01]).write(to: mediaFile)

        let item = makeItem(visibility: "PUBLIC", mediaReferences: [
            StoryMediaReference(elementId: "e1", mediaType: "video", localFilePath: mediaFile.path),
        ])
        await queue.enqueue(item)
        await queue.processNext()

        XCTAssertTrue(FileManager.default.fileExists(atPath: mediaFile.path),
                      "A retryable failure keeps the media — the next drain still needs it")
    }

    func test_clearAll_removesLocalMediaCopies() async throws {
        let mediaDir = tempDir.appendingPathComponent("pending_clearall", isDirectory: true)
        try FileManager.default.createDirectory(at: mediaDir, withIntermediateDirectories: true)
        let mediaFile = mediaDir.appendingPathComponent("clip.mp4")
        try Data([0x01]).write(to: mediaFile)

        let item = makeItem(visibility: "PUBLIC", mediaReferences: [
            StoryMediaReference(elementId: "e1", mediaType: "video", localFilePath: mediaFile.path),
        ])
        await queue.enqueue(item)
        await queue.clearAll()

        XCTAssertFalse(FileManager.default.fileExists(atPath: mediaFile.path),
                       "Logout clearAll must not leave the previous account's media on disk")
        let count = await queue.count
        XCTAssertEqual(count, 0)
    }

    // MARK: - E5 write-ahead : in-flight marking

    func test_processNext_skipsInFlightItems() async {
        // Handler AVANT l'enqueue : setPublishHandler auto-draine (M5) une
        // queue non vide, ce qui courserait le processNext explicite du test.
        let published = PublishedIds()
        await queue.setPublishHandler { item in
            await published.append(item.id)
            return "server-\(item.id)"
        }

        let uiDriven = makeItem(visibility: "PUBLIC")
        let queued = makeItem(visibility: "FRIENDS")
        await queue.enqueue(uiDriven)
        await queue.enqueue(queued)
        await queue.markInFlight(uiDriven.id)
        await queue.processNext()

        let ids = await published.values
        XCTAssertEqual(ids, [queued.id],
                       "The drain must skip the item whose upload is UI-driven right now")
        let stillQueued = await queue.pendingItems.map(\.id)
        XCTAssertTrue(stillQueued.contains(uiDriven.id),
                      "The in-flight item stays persisted (killed process = boot replays it)")
    }

    func test_dequeue_clearsInFlightMarker() async {
        let item = makeItem(visibility: "PUBLIC")
        await queue.enqueue(item)
        await queue.markInFlight(item.id)
        await queue.dequeue(item.id)
        let inFlight = await queue.isInFlight(item.id)
        XCTAssertFalse(inFlight)
    }

    func test_clearInFlight_makesItemEligibleForDrainAgain() async {
        let published = PublishedIds()
        await queue.setPublishHandler { item in
            await published.append(item.id)
            return "server-\(item.id)"
        }

        let item = makeItem(visibility: "PUBLIC")
        await queue.enqueue(item)
        await queue.markInFlight(item.id)
        await queue.clearInFlight(item.id)
        await queue.processNext()

        let ids = await published.values
        XCTAssertEqual(ids, [item.id])
    }

    /// Collecteur Sendable pour les handlers @Sendable de la queue.
    private actor PublishedIds {
        private(set) var values: [String] = []
        func append(_ id: String) { values.append(id) }
    }

    // MARK: - enqueue / dequeue

    func test_enqueue_addsItemToQueue() async {
        let item = makeItem(visibility: "PUBLIC")
        await queue.enqueue(item)
        let count = await queue.count
        XCTAssertEqual(count, 1)
    }

    func test_enqueue_returnsTempStoryId() async {
        let item = makeItem(visibility: "PUBLIC")
        let tempId = await queue.enqueue(item)
        XCTAssertEqual(tempId, item.tempStoryId)
        XCTAssertTrue(tempId.hasPrefix("pending_"))
    }

    func test_dequeue_removesItem() async {
        let item = makeItem(visibility: "PUBLIC")
        await queue.enqueue(item)
        await queue.dequeue(item.id)
        let count = await queue.count
        XCTAssertEqual(count, 0)
    }

    // MARK: - recoverLastStuckItem (offline draft recovery)

    func test_recoverLastStuckItem_returnsMostRecentStuckItem() async {
        let older = makeItem(visibility: "PUBLIC")
        let newer = makeItem(visibility: "FRIENDS")
        await queue.enqueue(older)
        await queue.enqueue(newer)

        // olderThan: 0 → both qualify; the most recent (append-ordered last) wins.
        let recovered = await queue.recoverLastStuckItem(olderThan: 0)
        XCTAssertEqual(recovered?.id, newer.id)
        XCTAssertEqual(recovered?.visibility, "FRIENDS")
    }

    func test_recoverLastStuckItem_skipsItemsYoungerThanThreshold() async {
        await queue.enqueue(makeItem(visibility: "PUBLIC"))
        // Just-enqueued items are still actively publishing, not yet stuck: a 1h
        // threshold must recover nothing.
        let recovered = await queue.recoverLastStuckItem(olderThan: 3600)
        XCTAssertNil(recovered)
    }

    // MARK: - processNext — success path

    func test_processNext_success_emitsPublishSucceeded() async {
        let item = makeItem(visibility: "PUBLIC")
        await queue.enqueue(item)

        let receivedExpectation = expectation(description: "publishSucceeded fires")
        var cancellables = Set<AnyCancellable>()
        var received: StoryPublishSuccess?
        queue.publishSucceeded.publisher
            .sink { payload in
                received = payload
                receivedExpectation.fulfill()
            }
            .store(in: &cancellables)

        await queue.setPublishHandler { _ in "server-story-42" }
        await queue.processNext()

        await fulfillment(of: [receivedExpectation], timeout: 2.0)
        XCTAssertEqual(received?.publishedStoryId, "server-story-42")
        XCTAssertEqual(received?.tempStoryId, item.tempStoryId)
        let remaining = await queue.count
        XCTAssertEqual(remaining, 0, "successfully published item is removed from the queue")
    }

    // MARK: - processNext — retryable failure

    func test_processNext_retryableFailure_bumpsRetryCount() async {
        // Set the handler BEFORE enqueuing so the M5 auto-drain trigger in
        // setPublishHandler does not fire (it only triggers when items is
        // non-empty at registration time). Without this ordering, the
        // auto-drain race-conditions with the explicit processNext() and
        // makes the asserted retryCount non-deterministic across runs.
        struct TransientError: Error {}
        await queue.setPublishHandler { _ in throw TransientError() }

        let item = makeItem(visibility: "PUBLIC")
        await queue.enqueue(item)
        await queue.processNext()

        let pending = await queue.pendingItems
        XCTAssertEqual(pending.count, 1, "retryable failures keep the item in queue")
        XCTAssertEqual(pending.first?.retryCount, 1)
        XCTAssertNotNil(pending.first?.lastError)
    }

    // MARK: - processNext — unrecoverable failure

    func test_processNext_unrecoverableError_movesToPermanentFailure() async {
        let item = makeItem(visibility: "PUBLIC")
        await queue.enqueue(item)

        let failedExpectation = expectation(description: "publishFailed fires")
        var cancellables = Set<AnyCancellable>()
        var received: StoryPublishFailure?
        queue.publishFailed.publisher
            .sink { payload in
                received = payload
                failedExpectation.fulfill()
            }
            .store(in: &cancellables)

        await queue.setPublishHandler { _ in
            throw StoryPublishUnrecoverableError("validation rejected")
        }
        await queue.processNext()

        await fulfillment(of: [failedExpectation], timeout: 2.0)
        if case .unrecoverable = received?.reason {
            // expected
        } else {
            XCTFail("expected .unrecoverable, got \(String(describing: received?.reason))")
        }
        let remaining = await queue.count
        XCTAssertEqual(remaining, 0, "unrecoverable failure removes item from queue")
    }

    // MARK: - Hash-check missing media

    func test_processNext_missingLocalMedia_movesToPermanentFailure() async {
        let bogusPath = tempDir.appendingPathComponent("does-not-exist.mp4").path
        let ref = StoryMediaReference(
            elementId: "media-1",
            mediaType: "video",
            localFilePath: bogusPath
        )
        let item = makeItem(visibility: "PUBLIC", mediaReferences: [ref])
        await queue.enqueue(item)

        let failedExpectation = expectation(description: "publishFailed fires for missing media")
        var cancellables = Set<AnyCancellable>()
        var received: StoryPublishFailure?
        queue.publishFailed.publisher
            .sink { payload in
                received = payload
                failedExpectation.fulfill()
            }
            .store(in: &cancellables)

        // Handler MUST NOT be called when media is missing.
        await queue.setPublishHandler { _ in
            XCTFail("publish handler should not be invoked when media is missing")
            return ""
        }
        await queue.processNext()

        await fulfillment(of: [failedExpectation], timeout: 2.0)
        if case .missingLocalMedia(let elementIds) = received?.reason {
            XCTAssertEqual(elementIds, ["media-1"])
        } else {
            XCTFail("expected .missingLocalMedia, got \(String(describing: received?.reason))")
        }
        let remaining = await queue.count
        XCTAssertEqual(remaining, 0)
    }

    // MARK: - Max retries reached

    func test_processNext_maxRetriesReached_movesToPermanentFailure() async {
        // Pre-seed an item with retryCount = 4 (one retry away from the cap).
        var item = makeItem(visibility: "PUBLIC")
        item.retryCount = 4
        await queue._testSetItems([item])

        let failedExpectation = expectation(description: "publishFailed fires for max retries")
        var cancellables = Set<AnyCancellable>()
        var received: StoryPublishFailure?
        queue.publishFailed.publisher
            .sink { payload in
                received = payload
                failedExpectation.fulfill()
            }
            .store(in: &cancellables)

        struct TransientError: Error {}
        await queue.setPublishHandler { _ in throw TransientError() }
        await queue.processNext()

        await fulfillment(of: [failedExpectation], timeout: 2.0)
        XCTAssertEqual(received?.reason, .maxRetriesReached)
        let remaining = await queue.count
        XCTAssertEqual(remaining, 0)
    }

    // MARK: - Failed items history (retry-able, media preserved)

    func test_processNext_unrecoverableError_addsToFailedPendingItems() async {
        // Handler BEFORE enqueue: setPublishHandler auto-drains (M5) a
        // non-empty queue, which would race the explicit processNext() below.
        await queue.setPublishHandler { _ in
            throw StoryPublishUnrecoverableError("validation rejected")
        }
        let item = makeItem(visibility: "PUBLIC")
        await queue.enqueue(item)
        await queue.processNext()

        let failed = await queue.failedPendingItems
        XCTAssertEqual(failed.map(\.id), [item.id])
        XCTAssertNotNil(failed.first?.lastError)
        let pending = await queue.pendingItems
        XCTAssertTrue(pending.isEmpty, "a permanently-failed item leaves the retry queue")
    }

    func test_processNext_permanentFailure_preservesLocalMedia() async throws {
        let mediaDir = tempDir.appendingPathComponent("pending_failed_history", isDirectory: true)
        try FileManager.default.createDirectory(at: mediaDir, withIntermediateDirectories: true)
        let mediaFile = mediaDir.appendingPathComponent("clip.mp4")
        try Data([0x01]).write(to: mediaFile)

        // Handler BEFORE enqueue: avoids racing the M5 auto-drain trigger.
        await queue.setPublishHandler { _ in
            throw StoryPublishUnrecoverableError("validation rejected")
        }
        let item = makeItem(visibility: "PUBLIC", mediaReferences: [
            StoryMediaReference(elementId: "e1", mediaType: "video", localFilePath: mediaFile.path),
        ])
        await queue.enqueue(item)
        await queue.processNext()

        XCTAssertTrue(FileManager.default.fileExists(atPath: mediaFile.path),
                      "A permanent failure must keep the media on disk so the user can retry from the failed-items history")
    }

    func test_retryFailedItem_movesItemBackToPendingQueue() async {
        var item = makeItem(visibility: "PUBLIC")
        item.retryCount = 3
        item.lastError = "boom"
        await queue._testSetFailedItems([item])

        await queue.retryFailedItem(item.id)

        let pending = await queue.pendingItems
        XCTAssertEqual(pending.map(\.id), [item.id])
        XCTAssertEqual(pending.first?.retryCount, 0)
        XCTAssertNil(pending.first?.lastError)
        let failed = await queue.failedPendingItems
        XCTAssertTrue(failed.isEmpty)
    }

    func test_discardFailedItem_removesItemAndDeletesMedia() async throws {
        let mediaDir = tempDir.appendingPathComponent("pending_discard", isDirectory: true)
        try FileManager.default.createDirectory(at: mediaDir, withIntermediateDirectories: true)
        let mediaFile = mediaDir.appendingPathComponent("clip.mp4")
        try Data([0x01]).write(to: mediaFile)

        let item = makeItem(visibility: "PUBLIC", mediaReferences: [
            StoryMediaReference(elementId: "e1", mediaType: "video", localFilePath: mediaFile.path),
        ])
        await queue._testSetFailedItems([item])

        await queue.discardFailedItem(item.id)

        let failed = await queue.failedPendingItems
        XCTAssertTrue(failed.isEmpty)
        XCTAssertFalse(FileManager.default.fileExists(atPath: mediaFile.path))
    }

    // MARK: - #10331 — annuler une story EN ATTENTE d'envoi

    func test_cancelPendingItem_onWaitingItem_removesItAndItsMedia() async throws {
        let mediaDir = tempDir.appendingPathComponent("pending_cancel", isDirectory: true)
        try FileManager.default.createDirectory(at: mediaDir, withIntermediateDirectories: true)
        let mediaFile = mediaDir.appendingPathComponent("clip.mp4")
        try Data([0x01]).write(to: mediaFile)
        let item = makeItem(visibility: "PUBLIC", mediaReferences: [
            StoryMediaReference(elementId: "e1", mediaType: "video", localFilePath: mediaFile.path),
        ])
        await queue.enqueue(item)
        let waiting = await queue.waitingItems
        XCTAssertEqual(waiting.map(\.id), [item.id], "une story en attente s'offre à l'annulation")

        let verdict = await queue.cancelPendingItem(item.id)

        XCTAssertEqual(verdict, .removed)
        let pending = await queue.pendingItems
        XCTAssertFalse(pending.contains { $0.id == item.id }, "rien ne part au retour du réseau")
        XCTAssertFalse(FileManager.default.fileExists(atPath: mediaFile.path))
    }

    func test_cancelPendingItem_onItemInFlight_leavesItUnderTheUpload() async {
        let item = makeItem(visibility: "PUBLIC")
        await queue.enqueue(item)
        await queue.markInFlight(item.id)

        let verdict = await queue.cancelPendingItem(item.id)

        XCTAssertEqual(verdict, .inFlight, "un téléversement en cours n'est pas retiré sous ses pieds")
        let pending = await queue.pendingItems
        XCTAssertTrue(pending.contains { $0.id == item.id })
        let waiting = await queue.waitingItems
        XCTAssertFalse(waiting.contains { $0.id == item.id }, "un item en vol ne s'offre pas à l'annulation")
        await queue.clearInFlight(item.id)
    }

    func test_cancelPendingItem_onUnknownItem_saysNotFound() async {
        let verdict = await queue.cancelPendingItem("absent")

        XCTAssertEqual(verdict, .notFound)
    }

    /// #13415 — une story non publiée ne quitte l'appareil que par le geste
    /// de son auteur : l'historique des échecs n'a plus de plafond qui jette
    /// la plus ancienne, ni ses médias.
    func test_failedItems_neverDropAStoryTheAuthorDidNotDelete() async throws {
        let mediaDir = tempDir.appendingPathComponent("pending_oldest_failed", isDirectory: true)
        try FileManager.default.createDirectory(at: mediaDir, withIntermediateDirectories: true)
        let oldestMedia = mediaDir.appendingPathComponent("clip.mp4")
        try Data([0x01]).write(to: oldestMedia)
        let oldest = makeItem(visibility: "PUBLIC", mediaReferences: [
            StoryMediaReference(elementId: "e0", mediaType: "video", localFilePath: oldestMedia.path),
        ])
        let seeded = [oldest] + (1..<20).map { _ in makeItem(visibility: "PUBLIC") }
        await queue._testSetFailedItems(seeded)

        // Handler BEFORE enqueue: avoids racing the M5 auto-drain trigger.
        await queue.setPublishHandler { _ in
            throw StoryPublishUnrecoverableError("validation rejected")
        }
        let newItem = makeItem(visibility: "PUBLIC")
        await queue.enqueue(newItem)
        await queue.processNext()

        let failed = await queue.failedPendingItems
        XCTAssertEqual(failed.count, 21)
        XCTAssertTrue(failed.contains { $0.id == oldest.id }, "la plus ancienne reste, l'auteur ne l'a pas supprimée")
        XCTAssertTrue(failed.contains { $0.id == newItem.id })
        XCTAssertTrue(FileManager.default.fileExists(atPath: oldestMedia.path), "ses médias restent aussi")
    }

    /// #26893 — une story d'autant de scènes qu'une publication en prend entre ENTIÈRE dans la file.
    func test_enqueue_aStoryOfEveryAllowedScene_staysWhole() async {
        await queue.setPublishHandler { _ in throw StoryPublishDeferredError() }
        await queue._testSetItems((1..<MAX_POST_MEDIA).map { _ in makeItem(visibility: "PUBLIC") })

        await queue.enqueue(makeItem(visibility: "PUBLIC"))

        let failed = await queue.failedPendingItems
        XCTAssertTrue(failed.isEmpty)
    }

    /// #13415 — une file pleine ne JETTE plus la story la plus ancienne : elle
    /// passe dans l'historique des échecs, où l'auteur la reprend ou la supprime.
    func test_enqueue_onAFullQueue_movesTheOldestToTheFailures_neverLosesIt() async {
        await queue.setPublishHandler { _ in throw StoryPublishDeferredError() }
        let pending = (0..<StoryPublishQueue.maxQueueSize).map { _ in makeItem(visibility: "PUBLIC") }
        await queue._testSetItems(pending)

        await queue.enqueue(makeItem(visibility: "PUBLIC"))

        let failed = await queue.failedPendingItems
        XCTAssertEqual(failed.map(\.id), [pending[0].id], "la plus ancienne attend son auteur dans « Brouillons »")
    }

    func test_clearAll_alsoPurgesFailedItemsAndMedia() async throws {
        let mediaDir = tempDir.appendingPathComponent("pending_clearall_failed", isDirectory: true)
        try FileManager.default.createDirectory(at: mediaDir, withIntermediateDirectories: true)
        let mediaFile = mediaDir.appendingPathComponent("clip.mp4")
        try Data([0x01]).write(to: mediaFile)

        let item = makeItem(visibility: "PUBLIC", mediaReferences: [
            StoryMediaReference(elementId: "e1", mediaType: "video", localFilePath: mediaFile.path),
        ])
        await queue._testSetFailedItems([item])
        await queue.clearAll()

        let failed = await queue.failedPendingItems
        XCTAssertTrue(failed.isEmpty)
        XCTAssertFalse(FileManager.default.fileExists(atPath: mediaFile.path))
    }

    // MARK: - Helpers

    // MARK: - Cycle brouillon/publication : le draftId traverse les dispositions

    func test_processNext_success_payloadCarriesTheDraftId() async {
        let item = makeItem(visibility: "PUBLIC", draftId: "draft-ok")
        await queue.enqueue(item)

        let receivedExpectation = expectation(description: "publishSucceeded carries draftId")
        var cancellables = Set<AnyCancellable>()
        var received: StoryPublishSuccess?
        queue.publishSucceeded.publisher
            .sink { payload in
                received = payload
                receivedExpectation.fulfill()
            }
            .store(in: &cancellables)

        await queue.setPublishHandler { _ in "server-story-1" }
        await queue.processNext()

        await fulfillment(of: [receivedExpectation], timeout: 2.0)
        XCTAssertEqual(
            received?.draftId, "draft-ok",
            "Le SUCCÈS serveur est le seul événement autorisé à supprimer le brouillon — il doit savoir lequel"
        )
    }

    func test_processNext_permanentFailure_payloadCarriesTheDraftId() async {
        let item = makeItem(visibility: "PUBLIC", draftId: "draft-ko")
        await queue.enqueue(item)

        let failedExpectation = expectation(description: "publishFailed carries draftId")
        var cancellables = Set<AnyCancellable>()
        var received: StoryPublishFailure?
        queue.publishFailed.publisher
            .sink { payload in
                received = payload
                failedExpectation.fulfill()
            }
            .store(in: &cancellables)

        await queue.setPublishHandler { _ in
            throw StoryPublishUnrecoverableError("validation rejected")
        }
        await queue.processNext()

        await fulfillment(of: [failedExpectation], timeout: 2.0)
        XCTAssertEqual(
            received?.draftId, "draft-ko",
            "L'échec PERMANENT ramène la story en brouillon : le payload doit désigner ce brouillon"
        )
    }

    private func makeItem(visibility: String,
                          mediaReferences: [StoryMediaReference] = [],
                          draftId: String? = nil) -> StoryPublishQueueItem {
        StoryPublishQueueItem(
            visibility: visibility,
            slidesPayload: Data("[]".utf8),
            mediaReferences: mediaReferences,
            draftId: draftId
        )
    }
}
