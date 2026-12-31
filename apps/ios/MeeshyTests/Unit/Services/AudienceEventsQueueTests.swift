import XCTest
import Combine
import UIKit
@testable import Meeshy
@testable import MeeshySDK

/// #26654 — les événements d'audience d'un compte partent en un lot par
/// fenêtre : combien de requêtes, lesquelles, et ce qu'une panne garde.
@MainActor
final class AudienceEventsQueueTests: XCTestCase {
    private var databasePath: String = ""
    private let suiteName = "audience-impressions-\(UUID().uuidString)"
    private let everything = ["view", "impression", "open", "dwell", "dwell-start"]

    override func setUp() async throws {
        try await super.setUp()
        databasePath = FileManager.default.temporaryDirectory
            .appendingPathComponent("audience-\(UUID().uuidString).db").path
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(atPath: databasePath)
        UserDefaults.standard.removePersistentDomain(forName: suiteName)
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
        retryLater: @escaping @MainActor () -> Void = {},
        notifications: NotificationCenter = NotificationCenter()
    ) -> Fixture {
        let service = MockPostService()
        let outbox = EngagementOutbox(dbPath: databasePath)
        let sut = AudienceEventsQueue(
            postService: service, outbox: outbox, accountId: account,
            isOnline: isOnline, retryLater: retryLater, window: window, notifications: notifications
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

    // MARK: - Les impressions voyagent dans le même lot

    private func makeImpressions(
        _ fixture: Fixture, source: String = "feed", surface: ReachSurface = .feed, window: Duration = .seconds(60),
        account: @escaping @MainActor () -> String? = { "u1" }
    ) throws -> ImpressionBatcher {
        ImpressionBatcher(
            source: source, surface: surface, audience: fixture.sut, window: window,
            defaults: try XCTUnwrap(UserDefaults(suiteName: suiteName)), accountId: account
        )
    }

    private func impression(_ postId: String, source: String = "feed", surface: ReachSurface = .feed) -> SocialEvent {
        .impression(postId: postId, source: source, surface: surface)
    }

    /// Ce qui est COMPTÉ : une impression de carte sans son rang ni sa mesure.
    private func counted(_ batch: [SocialEvent]) -> [SocialEvent] {
        batch.map {
            guard case .impression(let postId, let source, let surface, _, _) = $0 else { return $0 }
            return .impression(postId: postId, source: source, surface: surface)
        }
    }

    private func countedLots(_ fixture: Fixture) -> [[SocialEvent]] {
        fixture.service.recordedSocialEventBatches.map { counted($0) }
    }

    /// Le lecteur garde ses impressions dans les réglages réels : il part d'une
    /// file vide, quoi qu'un autre test y ait laissé.
    private func makeReader(_ fixture: Fixture) -> ReelsViewModel {
        ImpressionBatcher.purgeAllPendingImpressions()
        return ReelsViewModel(
            service: fixture.service, cache: MockReelFeedCache(),
            postDeletedEvents: Empty().eraseToAnyPublisher(),
            openSources: DetailOpenSources(), audience: fixture.sut
        )
    }

    private func leave(_ session: EngagementSession, in fixture: Fixture) async {
        await fixture.outbox.beginSession(session)
        await fixture.outbox.finalizeSession(session)
        fixture.sut.sendSoon()
    }

    /// Le geste entier, par le lecteur de réels : l'impression du réel quitté,
    /// sa durée, la vue et le premier contact du suivant.
    func test_aSwipedReel_costsOneRequest_itsImpressionIncluded() async {
        let fixture = makeSUT()
        fixture.service.recordSocialEventsResult = .success(SocialEventsReceipt(recorded: 1, rejected: 0, accepts: everything))
        let reader = makeReader(fixture)
        reader.recordView("r1")
        await fixture.sut.flushNow()

        let left = session("s1", postId: "r1", dwellMs: 4000)
        let next = session("s2", postId: "r2")
        await leave(left, in: fixture)
        fixture.sut.record([.dwellStart(next)])
        reader.recordView("r2")
        await fixture.sut.flushNow()

        XCTAssertEqual(countedLots(fixture).count, 2, "Deux réels, deux requêtes : l'impression n'a pas la sienne.")
        XCTAssertEqual(countedLots(fixture).last,
                       [view("r2"), .dwell(left), impression("r1", surface: .reels), .dwellStart(next)])
        await reader.flushImpressions()
    }

    func test_closingTheReader_sendsTheLastReelInOneRequest() async {
        let fixture = makeSUT()
        let reader = makeReader(fixture)
        reader.recordView("r1")
        let left = session("s1", postId: "r1", dwellMs: 4000)
        await leave(left, in: fixture)

        await reader.flushImpressions()

        XCTAssertEqual(countedLots(fixture).count, 1)
        XCTAssertEqual(countedLots(fixture).first?.map(\.postId), ["r1", "r1", "r1"])
        XCTAssertEqual(countedLots(fixture).first?.last, impression("r1", surface: .reels))
    }

    /// Avant la première réponse de la passerelle, ou devant une plus ancienne
    /// qui n'annonce rien : les premiers contacts seuls restent à part,
    /// l'impression garde sa place dans le lot commun.
    func test_withoutAnnouncement_theImpressionStillSharesTheCommonLot() async throws {
        let fixture = makeSUT()
        let feed = try makeImpressions(fixture)
        let left = session("s1", postId: "r1", dwellMs: 4000)
        let next = session("s2", postId: "r2")

        feed.record("p1")
        await swipe(fixture, from: left, to: next)
        await fixture.sut.flushNow()

        XCTAssertEqual(fixture.service.recordedSocialEventBatches,
                       [[view("r2"), .dwell(left), impression("p1")], [.dwellStart(next)]])
    }

    /// La passerelle n'écrit la mesure d'une impression qu'une fois : un lot
    /// parti pour une autre raison ne la coupe pas.
    func test_aCardStillOnScreen_keepsItsImpression_untilItLeaves() async throws {
        let fixture = makeSUT()
        let feed = try makeImpressions(fixture)
        let eventId = try XCTUnwrap(feed.recordListed("p1", position: 0, isVideo: false))

        fixture.sut.record([view("r1")])
        await fixture.sut.flushNow()
        XCTAssertEqual(fixture.service.recordedSocialEventBatches, [[view("r1")]])

        feed.noteGone(eventId)
        fixture.sut.record([view("r2")])
        await fixture.sut.flushNow()

        XCTAssertEqual(countedLots(fixture).last, [view("r2"), impression("p1")])
        XCTAssertEqual(fixture.service.recordedStampedSocialEventBatches.last?.last?.stamp.eventId, eventId)
    }

    func test_leavingTheApp_sendsEverySurfaceInOneLot_cardsOnScreenIncluded() async throws {
        let notifications = NotificationCenter()
        let fixture = makeSUT(notifications: notifications)
        let feed = try makeImpressions(fixture)
        let stories = try makeImpressions(fixture, source: "story", surface: .story)
        _ = feed.recordListed("p1", position: 0, isVideo: false)
        stories.record("s1")
        fixture.sut.record([view("r1")])

        notifications.post(name: UIApplication.willResignActiveNotification, object: nil)
        try await waitForCondition { fixture.service.recordSocialEventsCallCount > 0 }

        XCTAssertEqual(countedLots(fixture), [[view("r1"), impression("p1"), impression("s1", source: "story", surface: .story)]])
    }

    /// Repris aussitôt, ce qui défile pendant un envoi coûterait un lot par
    /// aller-retour du réseau : il attend sa propre fenêtre.
    func test_whatAppearsDuringASend_waitsForItsOwnWindow() async throws {
        let fixture = makeSUT()
        let feed = try makeImpressions(fixture)
        fixture.service.duringRecordSocialEvents = { [weak service = fixture.service, weak sut = fixture.sut, weak feed] in
            guard let service, service.recordSocialEventsCallCount < 5 else { return }
            feed?.record("p\(service.recordSocialEventsCallCount)")
            sut?.record([.view(postId: "r\(service.recordSocialEventsCallCount)", durationMs: nil, surface: .reels)])
        }
        feed.record("p0")
        fixture.sut.record([view("r0")])

        await fixture.sut.flushNow()
        fixture.service.duringRecordSocialEvents = nil

        XCTAssertEqual(fixture.service.recordedSocialEventBatches, [[view("r0"), impression("p0")]])
        XCTAssertEqual(feed.pendingImpressions.map(\.postId), ["p1"])
        XCTAssertEqual(fixture.sut.waitingEvents.map(\.postId), ["r1"])
    }

    /// Le lecteur se ferme pendant que le lot précédent voyage : ses impressions
    /// n'attendent pas qu'on le rouvre.
    func test_aSurfaceClosedDuringASend_stillSendsItsImpressions() async throws {
        let fixture = makeSUT()
        fixture.service.duringRecordSocialEvents = { [weak service = fixture.service] in
            guard service?.recordSocialEventsCallCount == 1 else { return }
            await self.showThenClose("p1", in: fixture)
            try? await Task.sleep(nanoseconds: 100_000_000)
        }
        fixture.sut.record([view("r1")])

        await fixture.sut.flushNow()
        fixture.service.duringRecordSocialEvents = nil

        XCTAssertEqual(fixture.service.recordedSocialEventBatches, [[view("r1")], [impression("p1")]])
    }

    /// La file de cette surface disparaît avec elle.
    private func showThenClose(_ postId: String, in fixture: Fixture) async {
        guard let closing = try? makeImpressions(fixture) else { return XCTFail("La file n'a pas pu s'ouvrir.") }
        closing.record(postId)
        await closing.flushNow()
    }

    /// Un lot parti pour une autre raison a tout pris : l'ancienne fenêtre ne
    /// déclenche pas une requête de plus pour la carte qui vient d'apparaître.
    func test_aLotThatTookTheImpressions_startsAFreshWindow() async throws {
        let window = 0.4
        let fixture = makeSUT()
        let feed = try makeImpressions(fixture, window: .seconds(window))
        feed.record("p0")
        try await Task.sleep(nanoseconds: 250_000_000)
        await fixture.sut.flushNow()

        let shown = Date()
        feed.record("p1")
        try await waitForCondition { fixture.service.recordSocialEventsCallCount == 2 }

        XCTAssertGreaterThan(Date().timeIntervalSince(shown), window * 0.9)
        XCTAssertEqual(fixture.service.recordedSocialEventBatches, [[impression("p0")], [impression("p1")]])
    }

    func test_viewsAndImpressions_neverExceedTheGatewayCapTogether() async throws {
        let fixture = makeSUT()
        let feed = try makeImpressions(fixture)
        fixture.sut.record((0..<150).map { view("r\($0)") })
        (0..<100).forEach { feed.record("p\($0)") }

        await fixture.sut.flushNow()

        XCTAssertEqual(fixture.service.recordedSocialEventBatches.map(\.count), [200, 50])
        XCTAssertEqual(fixture.service.recordedImpressionPostIds, (0..<100).map { "p\($0)" })
    }

    func test_aLotLostToTheNetwork_bringsItsImpressionsBack_withTheSameEventIds() async throws {
        let fixture = makeSUT()
        let feed = try makeImpressions(fixture)
        fixture.service.recordSocialEventsResultsQueue = [.failure(MeeshyError.network(.noConnection))]
        fixture.sut.record([view("r1")])
        feed.record("p1")

        await fixture.sut.flushNow()
        XCTAssertEqual(feed.pendingImpressions.map(\.postId), ["p1"], "Une panne ne perd aucune impression.")
        await fixture.sut.flushNow()

        let attempts = fixture.service.recordedStampedSocialEventBatches.map { $0.map(\.stamp.eventId) }
        XCTAssertEqual(attempts.count, 2)
        XCTAssertEqual(attempts.last, attempts.first, "Le rejeu porte les mêmes identifiants : la passerelle ne recompte pas.")
        XCTAssertTrue(feed.pendingImpressions.isEmpty)
    }

    /// Un lot mêlé refusé repart famille par famille : l'impression passe, sous
    /// son identifiant d'origine.
    func test_aRefusedMixedLot_resendsItsImpressionsAlone_withTheSameEventIds() async throws {
        let fixture = makeSUT()
        let feed = try makeImpressions(fixture)
        fixture.service.recordSocialEventsResultsQueue = [.failure(MeeshyError.server(statusCode: 400, message: "invalid"))]
        fixture.sut.record([view("r1")])
        feed.record("p1")

        await fixture.sut.flushNow()

        XCTAssertEqual(fixture.service.recordedSocialEventBatches,
                       [[view("r1"), impression("p1")], [view("r1")], [impression("p1")]])
        let stamps = fixture.service.recordedStampedSocialEventBatches
        XCTAssertEqual(stamps.last?.map(\.stamp.eventId), stamps.first?.suffix(1).map(\.stamp.eventId))
        XCTAssertTrue(feed.pendingImpressions.isEmpty)
    }

    /// #10398 — la session expirée n'efface pas ce qui a été vu.
    func test_anExpiredSession_keepsViewsAndImpressionsForLater() async throws {
        let fixture = makeSUT()
        let feed = try makeImpressions(fixture)
        fixture.service.recordSocialEventsResultsQueue = [.failure(MeeshyError.auth(.sessionExpired))]
        fixture.sut.record([view("r1")])
        feed.record("p1")

        await fixture.sut.flushNow()

        XCTAssertEqual(fixture.service.recordSocialEventsCallCount, 1)
        XCTAssertEqual(fixture.sut.waitingEvents.map(\.postId), ["r1"])
        XCTAssertEqual(feed.pendingImpressions.map(\.postId), ["p1"])
    }

    /// Le refus RÉEL de la route : elle admet aussi un visiteur, donc elle ne rend
    /// jamais 401 à un compte dont la session n'est plus admise.
    func test_aSessionTheRouteNoLongerAdmits_keepsViewsAndImpressionsForLater() async throws {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [UnadmittedSessionGateway.self]
        let api = APIClient(urlSession: URLSession(configuration: configuration))
        api.authToken = UnadmittedSessionGateway.liveToken
        UnadmittedSessionGateway.refusals.mutate { $0 = 0 }
        let sut = AudienceEventsQueue(
            postService: PostService(api: api), outbox: EngagementOutbox(dbPath: databasePath), accountId: { "u1" },
            isOnline: { true }, retryLater: {}, window: .seconds(60), notifications: NotificationCenter()
        )
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suiteName))
        let feed = ImpressionBatcher(source: "feed", surface: .feed, audience: sut, window: .seconds(60), defaults: defaults, accountId: { "u1" })
        sut.record([view("r1")])
        feed.record("p1")

        await sut.flushNow()

        XCTAssertEqual(UnadmittedSessionGateway.refusals.value, 1, "la route a répondu, et rien n'est reparti famille par famille")
        XCTAssertEqual(sut.waitingEvents.map(\.postId), ["r1"])
        XCTAssertEqual(feed.pendingImpressions.map(\.postId), ["p1"])
    }

    // MARK: - L'identité

    /// Un lot refusé repart famille par famille. Le compte a changé entre-temps :
    /// le reste attend le sien, il ne part pas sous le jeton de l'autre.
    func test_aRefusedLot_isNotResentUnderAnotherAccount() async throws {
        let account = LockBox("u1")
        let fixture = makeSUT(account: { account.value })
        let feed = try makeImpressions(fixture, account: { account.value })
        fixture.service.recordSocialEventsResultsQueue = [.failure(MeeshyError.server(statusCode: 400, message: "invalid"))]
        fixture.service.duringRecordSocialEvents = { account.mutate { $0 = "u2" } }
        fixture.sut.record([view("r1")])
        feed.record("p1")

        await fixture.sut.flushNow()
        fixture.service.duringRecordSocialEvents = nil

        XCTAssertEqual(fixture.service.recordSocialEventsCallCount, 1)
    }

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

    /// Une app tuée pendant l'envoi relit le lot au lancement suivant, sous les mêmes identifiants ; reçu, il quitte le disque.
    func test_aLotInFlight_staysOnDisk_untilItsVerdict() async throws {
        let fixture = makeSUT()
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suiteName))
        let key = ImpressionBatcher.storageKey(source: "feed", surface: .feed, accountId: "u1")
        let written = LockBox<[String]>([])
        let feed = try makeImpressions(fixture)
        feed.record("p1")
        let minted = feed.pendingImpressions.map(\.stamp.eventId)
        fixture.service.duringRecordSocialEvents = {
            let ids = ImpressionBatcher.restore(from: defaults, key: key).map(\.stamp.eventId)
            written.mutate { $0 = ids }
        }

        await fixture.sut.flushNow()
        fixture.service.duringRecordSocialEvents = nil

        XCTAssertEqual(written.value, minted)
        XCTAssertTrue(ImpressionBatcher.restore(from: defaults, key: key).isEmpty)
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

/// `POST /social/events` devant un compte dont la session n'est plus admise.
nonisolated private final class UnadmittedSessionGateway: URLProtocol, @unchecked Sendable {
    static let refusals = LockBox(0)
    /// `exp` lointain : seul le refus de la route parle de la session.
    static let liveToken = "eyJhbGciOiJIUzI1NiJ9."
        + Data(#"{"userId":"u1","exp":4102444800}"#.utf8).base64EncodedString().replacingOccurrences(of: "=", with: "")
        + ".sig"
    private static let body = Data(
        #"{"success":false,"error":"Missing or invalid session key","message":"Missing or invalid session key","code":"VALIDATION_ERROR"}"#.utf8)

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        Self.refusals.mutate { $0 += 1 }
        guard let url = request.url, let response = HTTPURLResponse(
            url: url, statusCode: 400, httpVersion: nil, headerFields: ["Content-Type": "application/json"]
        ) else { return }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Self.body)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}
