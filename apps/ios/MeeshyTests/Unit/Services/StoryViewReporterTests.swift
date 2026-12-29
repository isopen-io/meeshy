import XCTest
import GRDB
@testable import MeeshySDK
@testable import Meeshy

/// La vue d'une story part dans le lot commun, sans jamais dépendre de lui (#26654).
@MainActor
final class StoryViewReporterTests: XCTestCase {

    private var savedOutbox: (any DatabaseWriter)?
    private var base: DatabaseQueue!
    private var measuresPath = ""

    override func setUp() async throws {
        try await super.setUp()
        savedOutbox = await OfflineQueue.shared.outboxPool
        base = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: base)
        await OfflineQueue.shared.configure(pool: base)
        measuresPath = FileManager.default.temporaryDirectory.appendingPathComponent("measures-\(UUID().uuidString).db").path
    }

    override func tearDown() async throws {
        await OfflineQueue.shared.configure(pool: savedOutbox)
        savedOutbox = nil
        base = nil
        try? FileManager.default.removeItem(atPath: measuresPath)
        try await super.tearDown()
    }

    private func makeAudience(_ service: MockPostService) -> AudienceEventsQueue {
        AudienceEventsQueue(postService: service, outbox: EngagementOutbox(dbPath: measuresPath), accountId: { "u1" },
                            isOnline: { true }, retryLater: {}, window: .seconds(60))
    }

    private func rows() async throws -> [OutboxRecord] {
        try await base.read { try OutboxRecord.fetchAll($0) }
    }

    func test_aViewedStory_costsOneRequest_andItsRowIsWithdrawn() async throws {
        let service = MockPostService()
        let audience = makeAudience(service)

        try await StoryViewReporter.report("story1", entry: .listing(.storyRail), audience: audience, flushOutbox: {})
        let written = try await rows()
        XCTAssertEqual(written.count, 1, "la vue est écrite avant de partir")
        XCTAssertGreaterThan(try XCTUnwrap(written.first).nextAttemptAt, Date(), "le lot commun passe le premier")
        await audience.flushNow()

        XCTAssertEqual(service.recordedSocialEventBatches.map { $0.map(\.postId) }, [["story1"]])
        let remaining = try await rows()
        XCTAssertTrue(remaining.isEmpty)
    }

    /// Le lot perdu : la ligne rejoue, sous l'identifiant que le lot portait.
    func test_aViewWhoseLotIsLost_keepsItsRow_underTheSameEventId() async throws {
        let service = MockPostService()
        service.recordSocialEventsResult = .failure(MeeshyError.network(.noConnection))
        let audience = makeAudience(service)

        try await StoryViewReporter.report("story1", entry: .listing(.storyRail), audience: audience, flushOutbox: {})
        await audience.flushNow()

        let kept = try await rows()
        let payload = try JSONDecoder().decode(MarkStoryViewedPayload.self, from: XCTUnwrap(kept.first).payload)
        let sent = service.recordedStampedSocialEventBatches.first?.first?.stamp.eventId
        XCTAssertEqual(OutboxDispatcher.storyView(payload, queuedAt: Date()).stamp.eventId, sent)
        XCTAssertTrue(audience.waitingEvents.isEmpty, "une seule des deux la rejoue")
    }
}
