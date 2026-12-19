import XCTest
@testable import Meeshy
import MeeshySDK

/// Un mood emporte sa VILLE d'origine comme un post (spec « ville des publications » § 1) : en ligne, la ville relevée
/// part avec `StatusService.create` ; hors ligne, la ligne d'outbox porte la ville déjà connue. Sans accès, réglage
/// coupé ou position indisponible, rien ne part — et publier ne demande jamais l'autorisation.
@MainActor
final class StatusOriginPositionTests: XCTestCase {

    @MainActor
    private final class FixedOriginLocator: PublicationOriginLocating {
        let value: PostOriginPosition?
        private(set) var originCalls = 0
        private(set) var cachedCalls = 0
        nonisolated deinit {}
        init(_ value: PostOriginPosition?) { self.value = value }
        func origin() async -> PostOriginPosition? {
            originCalls += 1
            return value
        }
        func cachedOrigin() -> PostOriginPosition? {
            cachedCalls += 1
            return value
        }
    }

    private let courbevoie = PostOriginPosition(latitude: 48.9, longitude: 2.3, city: "Courbevoie", countryCode: "FR")

    private func makeSUT(origin: PostOriginPosition?, offline: Bool)
        -> (StatusViewModel, MockStatusService, MockOfflineQueue, FixedOriginLocator) {
        let service = MockStatusService()
        let queue = MockOfflineQueue()
        let locator = FixedOriginLocator(origin)
        let sut = StatusViewModel(
            mode: .friends,
            statusService: service,
            socialSocket: MockSocialSocket(),
            authManager: MockAuthManager(),
            offlineQueue: queue,
            postService: MockPostService(),
            isOffline: { offline },
            originLocator: locator
        )
        return (sut, service, queue, locator)
    }

    func test_setStatus_online_sendsTheCityToTheService() async {
        let (sut, service, _, locator) = makeSUT(origin: courbevoie, offline: false)

        await sut.setStatus(emoji: "🎉", content: "En forme")

        XCTAssertEqual(service.createCallCount, 1)
        XCTAssertEqual(service.lastCreateOriginPosition, courbevoie)
        XCTAssertEqual(locator.originCalls, 1, "en ligne, la ville se relève avec une attente bornée")
    }

    func test_setStatus_online_withoutCity_sendsNone() async {
        let (sut, service, _, _) = makeSUT(origin: nil, offline: false)

        await sut.setStatus(emoji: "🎉", content: "En forme")

        XCTAssertEqual(service.createCallCount, 1)
        XCTAssertNil(service.lastCreateOriginPosition)
    }

    func test_setStatus_offline_carriesTheKnownCityWithoutWaiting() async {
        let (sut, service, queue, locator) = makeSUT(origin: courbevoie, offline: true)

        await sut.setStatus(emoji: "🎉", content: "Hors ligne")

        XCTAssertEqual(service.createCallCount, 0)
        XCTAssertEqual((queue.enqueueCalls.first?.payload as? CreatePostPayload)?.originPosition, courbevoie)
        XCTAssertEqual(locator.originCalls, 0, "hors ligne, la ligne ne fait attendre aucun relevé")
        XCTAssertEqual(locator.cachedCalls, 1)
    }
}
