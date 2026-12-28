import XCTest
@testable import Meeshy
import MeeshySDK

/// #26654 — les événements d'audience d'un compte partent en un lot par
/// fenêtre : combien de requêtes, lesquelles, et ce qu'une panne garde.
@MainActor
final class AudienceEventsQueueTests: XCTestCase {
    private var databasePath: String = ""
    private let everything = ["view", "impression", "open", "dwell", "dwell-start"]

    override func setUp() async throws {
        try await super.setUp()
        databasePath = FileManager.default.temporaryDirectory
            .appendingPathComponent("audience-\(UUID().uuidString).db").path
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(atPath: databasePath)
        try await super.tearDown()
    }

    private struct Fixture {
        let sut: AudienceEventsQueue
        let service: MockPostService
        let outbox: EngagementOutbox
    }

    private func makeSUT(
        window: Duration = .seconds(60),
        account: @escaping @MainActor () -> String? = { "u1" },
        isOnline: @escaping @MainActor () -> Bool = { true },
        retryLater: @escaping @MainActor () -> Void = {}
    ) -> Fixture {
        let service = MockPostService()
        let outbox = EngagementOutbox(dbPath: databasePath)
        let sut = AudienceEventsQueue(
            postService: service, outbox: outbox, accountId: account,
            isOnline: isOnline, retryLater: retryLater, window: window
        )
        return Fixture(sut: sut, service: service, outbox: outbox)
    }

    private func session(_ id: String, postId: String, dwellMs: Int = 0) -> EngagementSession {
        EngagementSession(
            sessionId: id, userId: "u1", postId: postId, contentType: .reel, surface: .reels,
            startedAt: Date(timeIntervalSince1970: 1_700_000_000), dwellMs: dwellMs, watchMs: nil,
            mediaDurationMs: nil, completed: false, truncated: false, consent: "granted",
            actions: [], watchSamples: []
        )
    }

    private func view(_ postId: String) -> SocialEvent {
        .view(postId: postId, durationMs: nil, surface: .reels, entry: .listing(.reels))
    }

    /// Le geste d'un balayage : la mesure du réel quitté, puis le premier
    /// contact et la vue du suivant.
    private func swipe(_ fixture: Fixture, from left: EngagementSession, to next: EngagementSession) async {
        await fixture.outbox.beginSession(left)
        await fixture.outbox.finalizeSession(left)
        fixture.sut.sendSoon()
        fixture.sut.record([view(next.postId)])
        fixture.sut.record([.dwellStart(next)])
    }

    // MARK: - Un lot par fenêtre

    func test_aSwipedReel_costsOneRequest_onceTheGatewayAnnouncedFirstContacts() async {
        let fixture = makeSUT()
        fixture.service.recordSocialEventsResult = .success(SocialEventsReceipt(recorded: 1, rejected: 0, accepts: everything))
        fixture.sut.record([view("r0")])
        await fixture.sut.flushNow()

        let left = session("s1", postId: "r1", dwellMs: 4000)
        let next = session("s2", postId: "r2")
        await swipe(fixture, from: left, to: next)
        await fixture.sut.flushNow()

        XCTAssertEqual(fixture.service.recordedSocialEventBatches.dropFirst().map { $0 },
                       [[view("r2"), .dwell(left), .dwellStart(next)]],
                       "La vue, la mesure et le premier contact partent dans une seule requête.")
        XCTAssertTrue(fixture.sut.waitingEvents.isEmpty)
    }

    /// Une passerelle qui n'annonce rien refuserait le lot entier pour un
    /// `dwell-start` : il reste dans sa requête.
    func test_withoutAnnouncement_theFirstContactTravelsAlone() async {
        let fixture = makeSUT()
        let left = session("s1", postId: "r1", dwellMs: 4000)
        let next = session("s2", postId: "r2")

        await swipe(fixture, from: left, to: next)
        await fixture.sut.flushNow()

        XCTAssertEqual(fixture.service.recordedSocialEventBatches,
                       [[view("r2"), .dwell(left)], [.dwellStart(next)]])
    }

    func test_theWindow_groupsWhatIsRecordedWhileItIsOpen() async throws {
        let fixture = makeSUT(window: .milliseconds(60))

        fixture.sut.record([view("r1")])
        fixture.sut.record([view("r2")])
        XCTAssertEqual(fixture.service.recordSocialEventsCallCount, 0, "Rien ne part avant la fin de la fenêtre.")
        try await waitForCondition(timeout: 5) { fixture.service.recordSocialEventsCallCount == 1 }

        XCTAssertEqual(fixture.service.recordedSocialEventBatches, [[view("r1"), view("r2")]])
    }

    func test_nothingWaiting_sendsNothing() async {
        let fixture = makeSUT()

        await fixture.sut.flushNow()

        XCTAssertEqual(fixture.service.recordSocialEventsCallCount, 0)
    }

    func test_aLot_neverExceedsTheGatewayCap() async throws {
        let fixture = makeSUT()

        fixture.sut.record((0..<250).map { view("r\($0)") })
        await fixture.sut.flushNow()
        try await waitForCondition(timeout: 5) { fixture.service.recordedSocialEvents.count == 250 }

        XCTAssertEqual(fixture.service.recordedSocialEventBatches.map(\.count), [200, 50])
    }

    // MARK: - Une panne, un refus

    func test_aLotLostToTheNetwork_isResentWithTheSameEventIds() async {
        let retries = LockBox(0)
        let fixture = makeSUT(retryLater: { retries.mutate { $0 += 1 } })
        fixture.service.recordSocialEventsResultsQueue = [.failure(MeeshyError.network(.noConnection))]

        fixture.sut.record([view("r1"), view("r2")])
        await fixture.sut.flushNow()
        XCTAssertEqual(fixture.sut.waitingEvents.count, 2, "Une panne ne perd aucune vue.")
        XCTAssertEqual(retries.value, 1, "Un nouvel essai est prévu, sans attendre un geste.")
        await fixture.sut.flushNow()

        let attempts = fixture.service.recordedStampedSocialEventBatches.map { $0.map(\.stamp.eventId) }
        XCTAssertEqual(attempts.count, 2)
        XCTAssertEqual(attempts[1], attempts[0], "Le rejeu porte les mêmes identifiants : la passerelle ne recompte pas.")
        XCTAssertTrue(fixture.sut.waitingEvents.isEmpty)
    }

    /// Une passerelle revenue à une version antérieure refuse le lot mêlé : la
    /// vue et la mesure passent quand même.
    func test_aRefusedMixedLot_isSplit_soThatNoFamilyTakesTheOthersWithIt() async {
        let fixture = makeSUT()
        let left = session("s1", postId: "r1", dwellMs: 4000)
        let next = session("s2", postId: "r2")
        fixture.service.recordSocialEventsResultsQueue = [
            .success(SocialEventsReceipt(recorded: 1, rejected: 0, accepts: everything)),
            .failure(MeeshyError.server(statusCode: 400, message: "invalid")),
        ]
        fixture.sut.record([view("r0")])
        await fixture.sut.flushNow()

        await swipe(fixture, from: left, to: next)
        await fixture.sut.flushNow()

        XCTAssertEqual(fixture.service.recordedSocialEventBatches.dropFirst(2).map { $0 },
                       [[view("r2")], [.dwell(left)], [.dwellStart(next)]])
        XCTAssertTrue(fixture.sut.waitingEvents.isEmpty)
    }

    func test_offline_keepsEverythingAndSendsNothing() async {
        let retries = LockBox(0)
        let fixture = makeSUT(isOnline: { false }, retryLater: { retries.mutate { $0 += 1 } })

        fixture.sut.record([view("r1")])
        await fixture.sut.flushNow()

        XCTAssertEqual(fixture.service.recordSocialEventsCallCount, 0)
        XCTAssertEqual(fixture.sut.waitingEvents.map(\.postId), ["r1"])
        XCTAssertEqual(retries.value, 1)
    }

    // MARK: - L'identité

    func test_whatOneAccountSaw_neverLeavesUnderAnother() async {
        let account = LockBox("u1")
        let fixture = makeSUT(account: { account.value })
        fixture.sut.record([view("r1")])

        account.mutate { $0 = "u2" }
        await fixture.sut.flushNow()
        fixture.sut.record([view("r2")])
        await fixture.sut.flushNow()

        XCTAssertEqual(fixture.service.recordedSocialEventBatches, [[view("r2")]])
    }

    // MARK: - Les impressions montent dans le lot (#26654)

    private func makeBatcher(_ fixture: Fixture) throws -> ImpressionBatcher {
        let suite = "audience-impressions.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        addTeardownBlock { UserDefaults().removePersistentDomain(forName: suite) }
        return ImpressionBatcher(source: "reels", surface: .reels, postService: fixture.service, flushDelay: 60,
                                 defaults: defaults, accountId: { "u1" }, carrier: fixture.sut)
    }

    func test_aViewAndTwoPendingImpressions_shareOneRequest() async throws {
        let fixture = makeSUT()
        let batcher = try makeBatcher(fixture)
        batcher.record("r1")
        batcher.record("r2")

        fixture.sut.record([view("r1")])
        await fixture.sut.flushNow()

        XCTAssertEqual(fixture.service.recordedSocialEventBatches.map { $0.map(\.postId) }, [["r1", "r1", "r2"]])
        XCTAssertTrue(batcher.pendingImpressions.isEmpty)
    }

    func test_impressionsOfALostLot_leaveAgainUnderTheSameEventIds() async throws {
        let fixture = makeSUT()
        let batcher = try makeBatcher(fixture)
        fixture.service.recordSocialEventsResultsQueue = [.failure(MeeshyError.network(.noConnection))]
        batcher.record("r1")
        let minted = batcher.pendingImpressions.map(\.stamp.eventId)

        fixture.sut.record([view("r1")])
        await fixture.sut.flushNow()
        XCTAssertEqual(batcher.pendingImpressions.map(\.stamp.eventId), minted, "Une panne rend l'impression à sa file.")
        await fixture.sut.flushNow()

        let attempts = fixture.service.recordedStampedSocialEventBatches.map { $0.map(\.stamp.eventId) }
        XCTAssertEqual(attempts.count, 2)
        XCTAssertEqual(attempts.first, attempts.last)
        XCTAssertTrue(batcher.pendingImpressions.isEmpty)
    }

    /// Une carte encore à l'écran n'a pas fini de se mesurer : le lot suivant l'emporte, ou la fermeture de la surface.
    func test_aCardStillBeingMeasured_waitsForItsSurfaceToClose() async throws {
        let fixture = makeSUT(window: .milliseconds(20))
        let batcher = try makeBatcher(fixture)
        _ = batcher.recordListed("r1", position: 0, isVideo: true)

        await fixture.sut.flushNow()
        XCTAssertEqual(fixture.service.recordSocialEventsCallCount, 0)
        XCTAssertEqual(batcher.pendingImpressions.count, 1)

        await batcher.flushNow()
        fixture.sut.record([view("r1")])
        try await waitForCondition { batcher.pendingImpressions.isEmpty && fixture.service.recordSocialEventsCallCount == 1 }
        XCTAssertEqual(fixture.service.recordedSocialEventBatches.first?.count, 2)
    }

    // MARK: - La vue d'une story (#26654)

    private func storyView(_ storyId: String, received: LockBox<Int>) -> DurableSocialEvent {
        DurableSocialEvent(stamped: StampedSocialEvent.stamping(view(storyId), at: Date())) { received.mutate { $0 += 1 } }
    }

    func test_aStoryView_leavesWithItsFirstContact_andReleasesItsTrace() async {
        let fixture = makeSUT()
        let received = LockBox(0)
        fixture.service.recordSocialEventsResult = .success(SocialEventsReceipt(recorded: 1, rejected: 0, accepts: everything))
        fixture.sut.record([view("r0")])
        await fixture.sut.flushNow()

        let opened = session("s1", postId: "story1")
        fixture.sut.record(storyView("story1", received: received))
        fixture.sut.record([.dwellStart(opened)])
        await fixture.sut.flushNow()

        XCTAssertEqual(fixture.service.recordedSocialEventBatches.dropFirst().map { $0 }, [[view("story1"), .dwellStart(opened)]])
        XCTAssertEqual(received.value, 1)
    }

    /// Perdue avec son lot, ou hors ligne, la vue n'attend pas ici : sa ligne d'outbox la rejoue, une seule fois.
    func test_aStoryViewThatWasNotReceived_isLeftToItsTrace() async {
        for isOnline in [true, false] {
            let fixture = makeSUT(isOnline: { isOnline })
            let received = LockBox(0)
            fixture.service.recordSocialEventsResultsQueue = [.failure(MeeshyError.network(.noConnection))]

            fixture.sut.record(storyView("story1", received: received))
            fixture.sut.record([view("r1")])
            await fixture.sut.flushNow()

            XCTAssertEqual(fixture.sut.waitingEvents.map(\.postId), ["r1"])
            XCTAssertEqual(received.value, 0)
        }
    }
}
