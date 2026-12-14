import Combine
import XCTest
import MeeshySDK
@testable import Meeshy

private final class ExpectingNamer: LivePlaceNaming, @unchecked Sendable {
    private let lock = NSLock()
    private var calls = 0
    let name: String?
    let asked: XCTestExpectation

    init(name: String?, asked: XCTestExpectation) {
        self.name = name
        self.asked = asked
    }

    var count: Int { lock.withLock { calls } }

    func placeName(latitude: Double, longitude: Double) async -> String? {
        lock.withLock { calls += 1 }
        asked.fulfill()
        return name
    }
}

private struct FixedLocator: LiveDestinationLocating {
    let found: StickerLiveTarget?
    var delay: Duration = .zero

    func target(of place: String) async -> StickerLiveTarget? {
        guard delay > .zero else { return found }
        do { try await Task.sleep(for: delay) } catch { return nil }
        return found
    }
}

@MainActor
final class LiveSenderStatesTests: XCTestCase {

    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    private func session(_ userId: String = "6a0ad86a6e21a483b4443d12", latitude: Double = 45.7578,
                         longitude: Double = 4.832, minutesLeft: Double = 30,
                         device: LiveDeviceState? = LiveDeviceState(battery: 45, charging: true, network: .wifi))
        -> ActiveLiveLocation {
        ActiveLiveLocation(userId: userId, username: "lea", latitude: latitude, longitude: longitude,
                           expiresAt: now.addingTimeInterval(minutesLeft * 60),
                           startedAt: now.addingTimeInterval(-60), lastUpdated: now, device: device)
    }

    private let lea = "6a0ad86a6e21a483b4443d12"

    /// Un géocodeur qui ne trouve rien, et dont personne n'attend l'appel.
    private func silentNamer() -> ExpectingNamer {
        let asked = XCTestExpectation(description: "nommé")
        asked.assertForOverFulfill = false
        return ExpectingNamer(name: nil, asked: asked)
    }

    private func waitForPlace(_ store: LiveSenderStates) async {
        let named = expectation(description: "lieu posé")
        let watch = store.$states.first { [lea] in $0[lea]?.place != nil }.sink { _ in named.fulfill() }
        await fulfillment(of: [named], timeout: 2)
        watch.cancel()
    }

    func test_update_liveSession_servesPositionAndPhone() {
        let store = LiveSenderStates(namer: silentNamer())
        store.update([session()], isEndToEnd: false, now: now)
        let state = store.states[lea]
        XCTAssertEqual(state?.latitude, 45.7578)
        XCTAssertEqual(state?.device?.batteryText, "45 % ⚡")
    }

    func test_update_expiredOrEncrypted_servesNothing() {
        let store = LiveSenderStates(namer: silentNamer())
        store.update([session(minutesLeft: -1)], isEndToEnd: false, now: now)
        XCTAssertTrue(store.states.isEmpty)
        store.update([session()], isEndToEnd: true, now: now)
        XCTAssertTrue(store.states.isEmpty)
    }

    func test_update_sessionStops_removesItsState() {
        let store = LiveSenderStates(namer: silentNamer())
        store.update([session()], isEndToEnd: false, now: now)
        store.update([], isEndToEnd: false, now: now)
        XCTAssertNil(store.states[lea])
    }

    func test_update_namesThePlace_andRenamesOnlyAfterAMove() async {
        let asked = expectation(description: "nommé deux fois")
        asked.expectedFulfillmentCount = 2
        let namer = ExpectingNamer(name: "Bellecour, Lyon", asked: asked)
        let store = LiveSenderStates(namer: namer)
        store.update([session()], isEndToEnd: false, now: now)
        await waitForPlace(store)
        XCTAssertEqual(store.states[lea]?.place, "Bellecour, Lyon")

        store.update([session(latitude: 45.7579)], isEndToEnd: false, now: now)
        XCTAssertEqual(namer.count, 1)
        XCTAssertEqual(store.states[lea]?.place, "Bellecour, Lyon")

        store.update([session(latitude: 45.78)], isEndToEnd: false, now: now)
        await fulfillment(of: [asked], timeout: 2)
        XCTAssertEqual(namer.count, 2)
    }

    func test_follows_liveRouteOrPile_butNotFrozenOrClockOnly() {
        XCTAssertTrue(LiveSenderStates.follows(.route, slots: ["vivant": "distance", "lieu": "Lyon"]))
        XCTAssertTrue(LiveSenderStates.follows(.pile, slots: ["vivant": "batterie"]))
        XCTAssertTrue(LiveSenderStates.follows(.epingle, slots: ["vivant": "date", "lieu": "Lyon"]))
        XCTAssertFalse(LiveSenderStates.follows(.route, slots: ["lieu": "Lyon"]))
        XCTAssertFalse(LiveSenderStates.follows(.neon, slots: ["vivant": "heure"]))
    }

    func test_key_changesWhenThePhoneChanges() {
        let before = LiveSenderStatesHost.key([session()], isEndToEnd: false)
        let after = LiveSenderStatesHost.key([session(device: LiveDeviceState(battery: 40, network: .cellular))],
                                             isEndToEnd: false)
        XCTAssertNotEqual(before, after)
        XCTAssertNotEqual(before, LiveSenderStatesHost.key([session()], isEndToEnd: true))
    }

    // MARK: - La destination d'une route en direct

    private let lyon = StickerLiveTarget(latitude: 45.764, longitude: 4.8357)!

    func test_aimed_liveRoute_carriesItsDestination() async {
        let slots = await LiveRouteTarget.aimed(.route, slots: ["vivant": "distance", "lieu": "Lyon"],
                                                locator: FixedLocator(found: lyon))
        XCTAssertEqual(StickerLiveTarget.of(slots), lyon)
        XCTAssertEqual(slots["lieu"], "Lyon")
    }

    func test_aimed_frozenOrPlaceless_leavesSlotsAlone() async {
        let frozen = await LiveRouteTarget.aimed(.route, slots: ["lieu": "Lyon"], locator: FixedLocator(found: lyon))
        XCTAssertNil(StickerLiveTarget.of(frozen))
        let placeless = await LiveRouteTarget.aimed(.route, slots: ["vivant": "distance"],
                                                    locator: FixedLocator(found: lyon))
        XCTAssertNil(StickerLiveTarget.of(placeless))
    }

    func test_aimed_slowGeocoder_sendsWithoutDestination() async {
        let slots = await LiveRouteTarget.aimed(.route, slots: ["vivant": "distance", "lieu": "Lyon"],
                                                locator: FixedLocator(found: lyon, delay: .seconds(5)),
                                                patience: .milliseconds(50))
        XCTAssertNil(StickerLiveTarget.of(slots))
    }
}
