import XCTest
import MeeshySDK
@testable import Meeshy

/// Un géocodeur qui répond `found`, après `delay`, et compte qui l'a sollicité.
private final class CountingLocator: LiveDestinationLocating, @unchecked Sendable {
    private let lock = NSLock()
    private var calls = 0
    let found: StickerLiveTarget?
    let delay: Duration

    init(found: StickerLiveTarget?, delay: Duration = .zero) {
        self.found = found
        self.delay = delay
    }

    var count: Int { lock.withLock { calls } }

    func target(of place: String) async -> StickerLiveTarget? {
        lock.withLock { calls += 1 }
        guard delay > .zero else { return found }
        do { try await Task.sleep(for: delay) } catch { return nil }
        return found
    }
}

/// Un géocodeur SOURD à l'annulation : il répond quand il veut, comme un appel du système qui ne la relaie pas.
private struct DeafLocator: LiveDestinationLocating {
    func target(of place: String) async -> StickerLiveTarget? {
        await withCheckedContinuation { continuation in
            DispatchQueue.global().asyncAfter(deadline: .now() + 2) { continuation.resume(returning: nil) }
        }
    }
}

@MainActor
final class LiveSenderStatesTests: XCTestCase {

    private let now = Date(timeIntervalSince1970: 1_800_000_000)
    private let lea = "6a0ad86a6e21a483b4443d12"

    private func session(latitude: Double = 45.7578, minutesLeft: Double = 30, updatedMinutesAgo: Double = 0,
                         device: LiveDeviceState? = LiveDeviceState(battery: 45, charging: true, network: .wifi))
        -> ActiveLiveLocation {
        ActiveLiveLocation(userId: lea, username: "lea", latitude: latitude, longitude: 4.832,
                           expiresAt: now.addingTimeInterval(minutesLeft * 60),
                           startedAt: now.addingTimeInterval(-3_600),
                           lastUpdated: now.addingTimeInterval(-updatedMinutesAgo * 60), device: device)
    }

    func test_state_liveSession_servesPositionAndPhone() {
        let store = LiveSenderStates()
        store.update([session()], isEndToEnd: false)
        let state = store.state(of: lea, at: now)
        XCTAssertEqual(state?.latitude, 45.7578)
        XCTAssertEqual(state?.device?.batteryText, "45 % ⚡")
    }

    func test_state_encrypted_servesNothing() {
        let store = LiveSenderStates()
        store.update([session()], isEndToEnd: true)
        XCTAssertNil(store.state(of: lea, at: now))
    }

    func test_state_expiresWithTheSession_withoutAnyEvent() {
        let store = LiveSenderStates()
        store.update([session(minutesLeft: 2)], isEndToEnd: false)
        XCTAssertNotNil(store.state(of: lea, at: now))
        XCTAssertNil(store.state(of: lea, at: now.addingTimeInterval(3 * 60)))
    }

    func test_state_staleReading_isNotFollowed_likeThePeersPill() {
        let store = LiveSenderStates()
        store.update([session(updatedMinutesAgo: 4)], isEndToEnd: false)
        XCTAssertNotNil(store.state(of: lea, at: now))
        store.update([session(updatedMinutesAgo: LiveLocationPeers.staleAfter / 60 + 1)], isEndToEnd: false)
        XCTAssertNil(store.state(of: lea, at: now))
    }

    func test_state_sessionStops_removesIt() {
        let store = LiveSenderStates()
        store.update([session()], isEndToEnd: false)
        store.update([], isEndToEnd: false)
        XCTAssertNil(store.state(of: lea, at: now))
    }

    func test_follows_onlyTheMarkedFollowedDatum() {
        XCTAssertTrue(LiveSenderStates.follows(.route, slots: ["vivant": "distance", "lieu": "Lyon"]))
        XCTAssertTrue(LiveSenderStates.follows(.pile, slots: ["vivant": "batterie"]))
        XCTAssertFalse(LiveSenderStates.follows(.epingle, slots: ["vivant": "date", "lieu": "Tour Eiffel"]))
        XCTAssertFalse(LiveSenderStates.follows(.route, slots: ["lieu": "Lyon"]))
        XCTAssertFalse(LiveSenderStates.follows(.neon, slots: ["vivant": "heure"]))
    }

    func test_key_changesWhenThePhoneOrTheReadingChanges() {
        let before = LiveSenderStatesHost.key([session()], isEndToEnd: false)
        let phone = LiveSenderStatesHost.key([session(device: LiveDeviceState(battery: 40, network: .cellular))],
                                             isEndToEnd: false)
        XCTAssertNotEqual(before, phone)
        XCTAssertNotEqual(before, LiveSenderStatesHost.key([session(updatedMinutesAgo: 1)], isEndToEnd: false))
        XCTAssertNotEqual(before, LiveSenderStatesHost.key([session()], isEndToEnd: true))
    }

    // MARK: - La destination d'une route en direct

    private let lyon = StickerLiveTarget(latitude: 45.764, longitude: 4.8357)!
    private let liveRoute = ["vivant": "distance", "lieu": "Lyon"]

    func test_aimed_liveRoute_carriesItsDestination() async {
        let slots = await LiveRouteTarget.aimed(.route, slots: liveRoute, isEndToEnd: false,
                                                locator: CountingLocator(found: lyon))
        XCTAssertEqual(StickerLiveTarget.of(slots), lyon)
        XCTAssertEqual(slots["lieu"], "Lyon")
    }

    func test_aimed_encrypted_neverAsksTheGeocoder() async {
        let locator = CountingLocator(found: lyon)
        let slots = await LiveRouteTarget.aimed(.route, slots: liveRoute, isEndToEnd: true, locator: locator)
        XCTAssertEqual(locator.count, 0)
        XCTAssertEqual(slots, liveRoute)
    }

    func test_aimed_frozenOrPlaceless_leavesSlotsAlone() async {
        let locator = CountingLocator(found: lyon)
        let frozen = await LiveRouteTarget.aimed(.route, slots: ["lieu": "Lyon"], isEndToEnd: false, locator: locator)
        XCTAssertNil(StickerLiveTarget.of(frozen))
        let placeless = await LiveRouteTarget.aimed(.route, slots: ["vivant": "distance"], isEndToEnd: false,
                                                    locator: locator)
        XCTAssertNil(StickerLiveTarget.of(placeless))
        XCTAssertEqual(locator.count, 0)
    }

    func test_aimed_slowGeocoder_sendsWithoutDestination() async {
        let slots = await LiveRouteTarget.aimed(.route, slots: liveRoute, isEndToEnd: false,
                                                locator: CountingLocator(found: lyon, delay: .seconds(5)),
                                                patience: .milliseconds(50))
        XCTAssertNil(StickerLiveTarget.of(slots))
    }

    func test_aimed_geocoderDeafToCancellation_stillReturnsWithinPatience() async {
        let start = ContinuousClock.now
        let slots = await LiveRouteTarget.aimed(.route, slots: liveRoute, isEndToEnd: false,
                                                locator: DeafLocator(), patience: .milliseconds(50))
        XCTAssertLessThan(ContinuousClock.now - start, .milliseconds(1_000))
        XCTAssertNil(StickerLiveTarget.of(slots))
    }
}
