import CoreLocation
import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// LA VILLE D'ORIGINE DES PUBLICATIONS (spec du 2026-12-06 § 1) : jamais sans autorisation déjà accordée, jamais
/// quand le réglage est coupé, jamais plus fine que la ville, jamais au prix d'une attente — et elle atteint le fil
/// sur le chemin direct comme sur la file durable.
@MainActor
final class PublicationOriginLocatorTests: XCTestCase {

    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    @MainActor
    private final class FakeDevice: PublicationLocationReading {
        var authorizationStatus: CLAuthorizationStatus = .authorizedWhenInUse
        var lastFix: PublicationFix?
        var requested: PublicationFix?
        var name: PublicationPlaceName? = PublicationPlaceName(city: "Courbevoie", countryCode: "FR")
        private(set) var requestCount = 0
        private(set) var geocodeCount = 0

        nonisolated deinit {}

        func requestFix() async -> PublicationFix? {
            requestCount += 1
            return requested
        }

        func placeName(of fix: PublicationFix) async -> PublicationPlaceName? {
            geocodeCount += 1
            return name
        }
    }

    private func makeSUT(attaches: Bool = true) -> (PublicationOriginLocator, FakeDevice) {
        let device = FakeDevice()
        let now = self.now
        let sut = PublicationOriginLocator(attachesCity: { attaches }, device: device, now: { now })
        return (sut, device)
    }

    private func fix(ageSeconds: TimeInterval) -> PublicationFix {
        PublicationFix(latitude: 48.8973, longitude: 2.2531, timestamp: now.addingTimeInterval(-ageSeconds))
    }

    // MARK: - Les portes

    func test_origin_withoutAuthorization_isNil_andAsksNothing() async {
        for status: CLAuthorizationStatus in [.notDetermined, .denied, .restricted] {
            let (sut, device) = makeSUT()
            device.authorizationStatus = status
            device.lastFix = fix(ageSeconds: 0)

            let origin = await sut.origin()

            XCTAssertNil(origin)
            XCTAssertEqual(device.requestCount, 0)
            XCTAssertEqual(device.geocodeCount, 0)
        }
    }

    func test_origin_settingOff_isNil() async {
        let (sut, device) = makeSUT(attaches: false)
        device.lastFix = fix(ageSeconds: 0)

        let origin = await sut.origin()
        let cached = sut.cachedOrigin()

        XCTAssertNil(origin)
        XCTAssertNil(cached)
        XCTAssertEqual(device.requestCount, 0)
    }

    // MARK: - La ville

    func test_origin_freshLastFix_isRoundedToTheCity_withItsName() async throws {
        let (sut, device) = makeSUT()
        device.lastFix = fix(ageSeconds: 60)

        let resolved = await sut.origin()
        let origin = try XCTUnwrap(resolved)

        XCTAssertEqual(origin.latitude, 48.9, accuracy: 1e-9)
        XCTAssertEqual(origin.longitude, 2.3, accuracy: 1e-9)
        XCTAssertEqual(origin.city, "Courbevoie")
        XCTAssertEqual(origin.countryCode, "FR")
        XCTAssertEqual(device.requestCount, 0, "une position récente suffit")
    }

    func test_origin_staleLastFix_requestsAFreshOne() async throws {
        let (sut, device) = makeSUT()
        device.lastFix = fix(ageSeconds: PublicationOriginRule.freshness + 1)
        device.requested = PublicationFix(latitude: 45.7640, longitude: 4.8357, timestamp: now)

        let resolved = await sut.origin()
        let origin = try XCTUnwrap(resolved)

        XCTAssertEqual(device.requestCount, 1)
        XCTAssertEqual(origin.latitude, 45.8, accuracy: 1e-9)
    }

    func test_origin_geocodingFails_keepsTheCoordinateWithoutCity() async throws {
        let (sut, device) = makeSUT()
        device.lastFix = fix(ageSeconds: 0)
        device.name = nil

        let resolved = await sut.origin()
        let origin = try XCTUnwrap(resolved)

        XCTAssertNil(origin.city)
        XCTAssertEqual(origin.latitude, 48.9, accuracy: 1e-9)
    }

    func test_origin_namesACellOnlyOnce() async {
        let (sut, device) = makeSUT()
        device.lastFix = fix(ageSeconds: 0)

        _ = await sut.origin()
        _ = await sut.origin()

        XCTAssertEqual(device.geocodeCount, 1)
    }

    func test_cachedOrigin_neverWaits_andReusesAKnownName() async {
        let (sut, device) = makeSUT()
        device.lastFix = fix(ageSeconds: 0)

        XCTAssertNil(sut.cachedOrigin()?.city, "aucun nom n'est encore connu pour cette cellule")
        _ = await sut.origin()

        XCTAssertEqual(sut.cachedOrigin()?.city, "Courbevoie")
        XCTAssertEqual(device.requestCount, 0)
    }

    func test_cachedOrigin_withoutFreshFix_isNil() {
        let (sut, device) = makeSUT()
        device.lastFix = fix(ageSeconds: PublicationOriginRule.freshness + 1)

        XCTAssertNil(sut.cachedOrigin())
    }

    // MARK: - L'attente bornée

    func test_within_slowOperation_returnsNilAtTheDeadline() async {
        let value: Int? = await PublicationDeadline.within(0.05) {
            try? await Task.sleep(for: .seconds(5))
            return 42
        }

        XCTAssertNil(value)
    }

    func test_within_fastOperation_returnsItsValue() async {
        let value: Int? = await PublicationDeadline.within(5) { 42 }

        XCTAssertEqual(value, 42)
    }

    func test_geocodeBudget_neverFallsBelowItsFloor() {
        XCTAssertEqual(PublicationOriginRule.geocodeBudget(elapsed: 0), PublicationOriginRule.deadline)
        XCTAssertEqual(PublicationOriginRule.geocodeBudget(elapsed: 10), PublicationOriginRule.minimumGeocodeBudget)
    }

    // MARK: - Le dispatcher

    func test_resolved_carriedOrigin_wins() async {
        let carried = PostOriginPosition(latitude: 48.9, longitude: 2.3, city: "Courbevoie")
        let payload = CreatePostPayload(clientMutationId: "c", content: "x", attachmentIds: [], visibility: "PUBLIC",
                                        originPosition: carried)

        let origin = await PublicationOriginRule.resolved(carried: payload.originPosition) { PostOriginPosition(latitude: 1, longitude: 1) }

        XCTAssertEqual(origin, carried)
    }

    func test_resolved_rowWithoutOrigin_resolvesNow() async {
        let payload = CreatePostPayload(clientMutationId: "c", content: "x", attachmentIds: [], visibility: "PUBLIC")
        let now = PostOriginPosition(latitude: 45.76, longitude: 4.83, city: "Lyon")

        let origin = await PublicationOriginRule.resolved(carried: payload.originPosition) { now }

        XCTAssertEqual(origin?.city, "Lyon")
    }

    func test_createPostBody_encodesTheOriginOnlyWhenPresent() throws {
        func body(_ origin: PostOriginPosition?) throws -> [String: Any] {
            let value = CreatePostBody(
                content: "x", mediaIds: nil, visibility: "PUBLIC", originalLanguage: nil, type: nil, moodEmoji: nil,
                audioUrl: nil, audioDuration: nil, visibilityUserIds: nil, location: nil, mentions: nil,
                discoverabilityPrecision: nil, repostOfId: nil, mobileTranscription: nil, storyEffects: nil,
                mediaCaption: nil, mediaAlt: nil, allowSoundExtraction: nil, commentsDisabled: nil, communityId: nil,
                originPosition: origin
            )
            let data = try JSONEncoder().encode(value)
            return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        }

        XCTAssertNil(try body(nil)["originPosition"])
        let served = try body(PostOriginPosition(latitude: 48.8973, longitude: 2.2531, city: "Courbevoie"))
        XCTAssertEqual((served["originPosition"] as? [String: Any])?["latitude"] as? Double, 48.9)
    }

    // MARK: - Le fil

    @MainActor
    private final class FixedOriginLocator: PublicationOriginLocating {
        let value: PostOriginPosition?
        nonisolated deinit {}
        init(_ value: PostOriginPosition?) { self.value = value }
        func origin() async -> PostOriginPosition? { value }
        func cachedOrigin() -> PostOriginPosition? { value }
    }

    private func makeFeed(origin: PostOriginPosition?) -> (FeedViewModel, MockPostService, MockOfflineQueue) {
        let postService = MockPostService()
        let queue = MockOfflineQueue()
        let sut = FeedViewModel(
            api: MockAPIClientForApp(),
            socialSocket: MockSocialSocket(),
            postService: postService,
            languageProvider: MockLanguageProvider(preferredLanguages: []),
            offlineQueue: queue,
            originLocator: FixedOriginLocator(origin)
        )
        return (sut, postService, queue)
    }

    func test_createPost_directPath_sendsTheOriginToTheService() async {
        let origin = PostOriginPosition(latitude: 48.9, longitude: 2.3, city: "Courbevoie", countryCode: "FR")
        let (sut, postService, _) = makeFeed(origin: origin)

        await sut.createPost(content: "", location: SharedPlace(latitude: 48.85, longitude: 2.29, name: "Ici"))

        XCTAssertEqual(postService.lastCreateOriginPosition, origin)
    }

    func test_createPost_durableTextPath_carriesTheOriginInThePayload() async {
        let origin = PostOriginPosition(latitude: 48.9, longitude: 2.3, city: "Courbevoie", countryCode: "FR")
        let (sut, _, queue) = makeFeed(origin: origin)

        await sut.createPost(content: "Bonjour")

        XCTAssertEqual((queue.lastPayload as? CreatePostPayload)?.originPosition, origin)
    }

    func test_createPost_withoutOrigin_sendsNone() async {
        let (sut, _, queue) = makeFeed(origin: nil)

        await sut.createPost(content: "Bonjour")

        XCTAssertNil((queue.lastPayload as? CreatePostPayload)?.originPosition)
    }
}
