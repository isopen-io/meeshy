import XCTest
import SwiftUI
@testable import Meeshy
import MeeshySDK

/// #26654 — ouvrir le détail d'un post compte son impression, sa vue et son premier contact dès l'apparition : ils
/// partent dans un seul lot, quel que soit le temps que mettent le post et ses commentaires.
@MainActor
final class PostDetailOpeningAudienceTests: XCTestCase {
    private var databasePath = ""
    private let postId = "opening-\(UUID().uuidString)"

    override func setUp() async throws {
        try await super.setUp()
        databasePath = FileManager.default.temporaryDirectory
            .appendingPathComponent("opening-\(UUID().uuidString).db").path
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(atPath: databasePath)
        try await super.tearDown()
    }

    // MARK: - Un seul lot

    /// Le post puis ses commentaires mettent chacun cinq fenêtres d'envoi à venir : trois secondes de commentaires pour
    /// une fenêtre d'une seconde, en plus court.
    func test_openPost_whileThePostAndItsCommentsLoad_sendsOneLot_firstContactIncluded() async {
        let fixture = makeSUT(gateway: Self.announcingGateway, window: .milliseconds(200))
        await learnTheGateway(fixture)
        fixture.service.readDelay = .seconds(1)
        let commentsAskedWhenItLeft = LockBox<[Int]>([])
        fixture.service.duringRecordSocialEvents = { [weak service = fixture.service] in
            guard let service else { return }
            commentsAskedWhenItLeft.mutate { $0.append(service.getCommentsCallCount) }
        }

        await appear(fixture)
        await fixture.audience.flushNow()
        fixture.service.duringRecordSocialEvents = nil

        XCTAssertEqual(Array(lots(fixture).dropFirst()), [["impression", "view", "dwell-start"]],
                       "L'ouverture est une seule requête.")
        XCTAssertEqual(commentsAskedWhenItLeft.value, [0], "Elle part avant même que le post soit là.")
    }

    /// Une passerelle qui n'annonce rien refuserait le lot pour un premier contact : lui seul reste à part, et
    /// l'impression et la vue ne l'attendent pas.
    func test_openPost_withAGatewayThatAnnouncesNothing_leavesOnlyTheFirstContactApart() async {
        let fixture = makeSUT(gateway: Self.silentGateway, window: .milliseconds(200))
        await learnTheGateway(fixture)
        fixture.service.readDelay = .seconds(1)

        await appear(fixture)
        await fixture.audience.flushNow()

        XCTAssertEqual(Array(lots(fixture).dropFirst()), [["impression", "view"], ["dwell-start"]])
    }

    // MARK: - Une ouverture, une fois

    func test_openPost_backFromAPushedScreen_countsNoSecondOpening() async {
        let fixture = makeSUT(gateway: Self.announcingGateway)
        let session = await appear(fixture)
        await session.onDisappear()

        await appear(fixture)
        await fixture.audience.flushNow()

        XCTAssertEqual(fixture.service.recordedImpressions.map(\.postId), [postId])
        XCTAssertEqual(fixture.service.recordedViews.map(\.postId), [postId])
        XCTAssertEqual(fixture.service.getPostCallCount, 1, "Le post déjà à l'écran n'est pas relu.")
    }

    func test_openPost_ofAPublicationStillQueued_sendsNothing() async {
        let fixture = makeSUT(gateway: Self.announcingGateway)

        await fixture.sut.openPost(ClientMutationId.generate())
        await fixture.audience.flushNow()

        XCTAssertEqual(fixture.service.recordSocialEventsCallCount, 0)
        XCTAssertEqual(fixture.service.getPostCallCount, 0)
    }

    // MARK: - Les compteurs affichés

    /// L'ouverture est comptée avant que le post soit là : il la montre en arrivant, et ne la remontre pas au retour.
    func test_openPost_showsTheOpeningOnTheServedCounters_once() async {
        let fixture = makeSUT(gateway: Self.announcingGateway)
        fixture.service.getPostResult = .success(servedPost(impressions: 10, openings: 4))

        await fixture.sut.openPost(postId)
        await fixture.sut.openPost(postId)

        XCTAssertEqual(fixture.sut.post?.impressionCount, 11)
        XCTAssertEqual(fixture.sut.post?.postOpenCount, 5)
    }

    /// Le post que le serveur vient de dire se rouvre sans être relu (#26655) : il montre l'ouverture comme un post servi.
    func test_openPost_ofAPostJustRead_showsTheOpening_withoutReadingIt() async throws {
        let socket = MockSocialSocket()
        socket.connect()
        let reads = PublicationReads(socket: socket, reader: { ["u1"] })
        let fixture = makeSUT(gateway: Self.announcingGateway, reads: reads)
        let served = servedPost(impressions: 10, openings: 4)
        try await CacheCoordinator.shared.feed.save([served.toFeedPost()], for: postId)
        reads.settle(reads.begin(postId), served: served)

        await fixture.sut.openPost(postId)
        await CacheCoordinator.shared.feed.invalidate(for: postId)

        XCTAssertEqual(fixture.service.getPostCallCount, 0)
        XCTAssertEqual(fixture.sut.post?.impressionCount, 11)
        XCTAssertEqual(fixture.sut.post?.postOpenCount, 5)
    }

    /// Relu après une panne, le post porte déjà l'ouverture : le serveur l'a comptée entre-temps.
    func test_openPost_whoseFirstReadFailed_keepsTheServedCountersOnRetry() async {
        let fixture = makeSUT(gateway: Self.announcingGateway)
        fixture.service.getPostResult = .failure(MeeshyError.server(statusCode: 500, message: "panne"))
        await fixture.sut.openPost(postId)

        fixture.service.getPostResult = .success(servedPost(impressions: 11, openings: 5))
        await fixture.sut.loadPost(postId)

        XCTAssertEqual(fixture.sut.post?.impressionCount, 11)
        XCTAssertEqual(fixture.sut.post?.postOpenCount, 5)
    }

    // MARK: - L'écran, monté

    func test_thePostDetailScreen_countsItsOpening_beforeReadingAnything() async {
        let origin = MeeshyConfig.shared.apiBaseURL
        MeeshyConfig.shared.apiBaseURL = "http://127.0.0.1:9/api/v1"
        defer { MeeshyConfig.shared.apiBaseURL = origin }
        let service = MockPostService()
        service.getPostResult = .failure(MeeshyError.server(statusCode: 404, message: "Post not found"))
        let audience = OpeningOrderRecorder(service: service)
        let model = makeModel(service: service, audience: audience)
        let post = FeedPost(id: postId, author: "Awa", authorId: "a1", content: "Bonjour", timestamp: Date())

        let screen = RenderedScreen(
            PostDetailView(postId: postId, initialPost: post, viewModel: model)
                .environmentObject(StatusViewModel())
                .environmentObject(StoryViewModel())
                .environmentObject(Router())
        )
        defer { screen.dismount() }
        let readsItsComments = await screen.waitUntil { service.getCommentsCallCount > 0 }

        XCTAssertTrue(readsItsComments, "L'écran lit ses commentaires.")
        XCTAssertEqual(audience.readsBeforeTheOpening, 0, "Ni le post ni ses commentaires ne passent avant l'ouverture.")
        XCTAssertEqual(kinds(audience.events), ["impression", "view"])
    }

    // MARK: - Fabriques

    private struct Fixture {
        let sut: PostDetailViewModel
        let audience: AudienceEventsQueue
        let service: MockPostService
        let tracker: EngagementTracker
    }

    /// Fenêtre longue par défaut : un témoin qui vide la file lui-même ne doit pas croiser l'envoi de la fenêtre, qui
    /// rendrait la main avant que le lot soit parti.
    private func makeSUT(
        gateway: SocialEventsReceipt, window: Duration = .seconds(60), reads: PublicationReads = .shared
    ) -> Fixture {
        let service = MockPostService()
        service.recordSocialEventsResult = .success(gateway)
        let audience = AudienceEventsQueue(
            postService: service, outbox: EngagementOutbox(dbPath: databasePath), accountId: { "u1" },
            isOnline: { true }, retryLater: {}, window: window, notifications: NotificationCenter()
        )
        let tracker = EngagementTracker(
            sink: FirstContactSink(audience: audience), nowMs: { 0 },
            userIdProvider: { "u1" }, consentProvider: { true }
        )
        return Fixture(
            sut: makeModel(service: service, audience: audience, reads: reads),
            audience: audience, service: service, tracker: tracker
        )
    }

    private func makeModel(
        service: MockPostService, audience: any AudienceEventsRecording, reads: PublicationReads = .shared
    ) -> PostDetailViewModel {
        PostDetailViewModel(
            postService: service,
            languageProvider: MockLanguageProvider(preferredLanguages: []),
            offlineQueue: MockOfflineQueue(),
            socialSocket: MockSocialSocket(),
            openSources: DetailOpenSources(),
            audience: audience,
            reads: reads
        )
    }

    /// Ce que l'écran fait en apparaissant : la séance s'ouvre (`.trackEngagement`), puis le post et ses commentaires
    /// se lisent (`.task`).
    @discardableResult
    private func appear(_ fixture: Fixture) async -> TrackEngagementCoordinator {
        let session = TrackEngagementCoordinator(
            postId: postId, contentType: .post, surface: .detail, tracker: fixture.tracker)
        session.onAppear()
        await fixture.sut.openPost(postId)
        await fixture.sut.loadComments(postId)
        return session
    }

    /// Un premier lot apprend à la file ce que la passerelle accepte.
    private func learnTheGateway(_ fixture: Fixture) async {
        fixture.audience.record([.view(postId: "before", durationMs: nil, surface: .detail)])
        await fixture.audience.flushNow()
    }

    private func lots(_ fixture: Fixture) -> [[String]] {
        fixture.service.recordedSocialEventBatches.map { kinds($0) }
    }

    private func kinds(_ events: [SocialEvent]) -> [String] {
        events.map { event in
            switch event {
            case .impression: return "impression"
            case .view: return "view"
            case .open: return "open"
            case .dwell: return "dwell"
            case .dwellStart: return "dwell-start"
            }
        }
    }

    private func servedPost(impressions: Int, openings: Int) -> APIPost {
        JSONStub.decode("""
        {"id":"\(postId)","type":"POST","content":"Bonjour","createdAt":"2026-12-28T00:00:00.000Z",\
        "author":{"id":"a1","username":"awa"},"impressionCount":\(impressions),"postOpenCount":\(openings)}
        """)
    }

    // MARK: - Ce que répond `POST /social/events`, lu par le vrai décodeur

    private static var announcingGateway: SocialEventsReceipt {
        receipt("""
        {"success":true,"data":{"recorded":3,"rejected":0,"ignored":0,\
        "accepts":["impression","open","view","dwell","dwell-start","download","interaction"],\
        "sampling":{"scroll":1,"playback":1,"visibility":1}}}
        """)
    }

    private static var silentGateway: SocialEventsReceipt {
        receipt("""
        {"success":true,"data":{"recorded":2,"rejected":0}}
        """)
    }

    private static func receipt(_ json: String) -> SocialEventsReceipt {
        let response: APIResponse<SocialEventsReceipt> = JSONStub.decode(json)
        return response.data
    }
}

/// Le premier contact du traceur, déposé dans la file du témoin au lieu de celle de l'app.
@MainActor
private final class FirstContactSink: EngagementSinking {
    nonisolated deinit {}

    private let audience: AudienceEventsQueue

    init(audience: AudienceEventsQueue) { self.audience = audience }

    func beginSession(_ s: EngagementSession) async {}
    func checkpoint(_ s: EngagementSession) async {}
    func finalizeSession(_ s: EngagementSession) async {}
    func requestFlush() async {}
    func announceSession(_ s: EngagementSession) async { audience.record([.dwellStart(s)]) }
}

/// Retient combien de lectures étaient déjà parties quand l'ouverture a été comptée.
@MainActor
private final class OpeningOrderRecorder: AudienceEventsRecording {
    nonisolated deinit {}

    private let service: MockPostService
    private(set) var events: [SocialEvent] = []
    private(set) var readsBeforeTheOpening: Int?

    init(service: MockPostService) { self.service = service }

    func record(_ events: [SocialEvent]) {
        readsBeforeTheOpening = readsBeforeTheOpening ?? (service.getPostCallCount + service.getCommentsCallCount)
        self.events += events
    }

    func carry(_ companion: any AudienceLotCompanion) {}
    func flushNow() async {}
}
