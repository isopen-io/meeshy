import Combine
import MeeshySDK
import XCTest
@testable import Meeshy

/// #23812 — l'émetteur du partage de position en direct dans une conversation : ce qui part, à quel grain, à quel
/// rythme, et quand il s'arrête.
@MainActor
final class ConversationLiveLocationSharerTests: XCTestCase {

    private final class Clock {
        var now = Date(timeIntervalSince1970: 1_797_238_800)
        func advance(_ seconds: TimeInterval) { now = now.addingTimeInterval(seconds) }
    }

    private struct SUT {
        let sharer: ConversationLiveLocationSharer
        let fixes: FakeSharedLocationFixSource
        let battery: FakeLiveShareBattery
        let sender: RecordingLiveLocationSender
        let wakes: FakeSharedLocationWakeScheduler
        let clock: Clock
    }

    private func makeSUT(
        precision: LocationPrecision = .exact,
        network: NetworkCondition = .wifi,
        reading: BatteryReading? = BatteryReading(level: 87, charging: false, lowPower: false)
    ) -> SUT {
        let fixes = FakeSharedLocationFixSource()
        let battery = FakeLiveShareBattery(reading: reading)
        let sender = RecordingLiveLocationSender()
        let wakes = FakeSharedLocationWakeScheduler()
        let clock = Clock()
        let sharer = ConversationLiveLocationSharer(
            fixes: fixes,
            battery: battery,
            network: { network },
            sender: sender,
            precision: { precision },
            wakes: wakes,
            now: { clock.now }
        )
        return SUT(sharer: sharer, fixes: fixes, battery: battery, sender: sender, wakes: wakes, clock: clock)
    }

    private func fix(_ latitude: Double, _ longitude: Double, accuracy: Double? = 12) -> SharedLocationFix {
        SharedLocationFix(latitude: latitude, longitude: longitude, accuracy: accuracy)!
    }

    private func drain() async {
        for _ in 0..<200 { await Task.yield() }
    }

    private func move(_ sut: SUT, to fix: SharedLocationFix, after seconds: TimeInterval) async {
        sut.clock.advance(seconds)
        sut.fixes.subject.send(fix)
        await drain()
    }

    // MARK: - Démarrer

    func test_start_withAFix_publishesTheFirstPointWithThePhoneState() async {
        let sut = makeSUT()

        let outcome = await sut.sharer.start(conversationId: "c1", durationMinutes: 30)

        XCTAssertEqual(outcome, .started)
        XCTAssertEqual(sut.sender.calls, [
            .start("c1", latitude: 48.85, longitude: 2.35, durationMinutes: 30,
                   device: LiveDeviceState(battery: 85, charging: false, network: .wifi))
        ])
        XCTAssertTrue(sut.fixes.isFollowing)
        XCTAssertTrue(sut.battery.monitoringEnabled)
    }

    func test_start_recordsTheShareUntilItsDeadline() async {
        let sut = makeSUT()

        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30)

        let share = sut.sharer.shares["c1"]
        XCTAssertEqual(share?.durationMinutes, 30)
        XCTAssertEqual(share?.expiresAt, sut.clock.now.addingTimeInterval(1_800))
        XCTAssertEqual(sut.wakes.delays, [1_800])
    }

    func test_start_locationDenied_sendsNothingAndFollowsNothing() async {
        let sut = makeSUT()
        sut.fixes.result = .denied

        let outcome = await sut.sharer.start(conversationId: "c1", durationMinutes: 15)

        XCTAssertEqual(outcome, .locationDenied)
        XCTAssertTrue(sut.sender.calls.isEmpty)
        XCTAssertFalse(sut.fixes.isFollowing)
        XCTAssertNil(sut.sharer.shares["c1"])
    }

    func test_start_locationUnavailable_saysSo() async {
        let sut = makeSUT()
        sut.fixes.result = .unavailable

        let outcome = await sut.sharer.start(conversationId: "c1", durationMinutes: 15)

        XCTAssertEqual(outcome, .locationUnavailable)
        XCTAssertTrue(sut.sender.calls.isEmpty)
    }

    func test_start_withoutABatteryReading_publishesTheNetworkAlone() async {
        let sut = makeSUT(network: .badCellular, reading: nil)

        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 15)

        XCTAssertEqual(sut.sender.calls.first?.device, LiveDeviceState(network: .cellular))
    }

    // MARK: - Précision

    func test_start_atCityPrecision_neverRevealsTheStreet() async {
        let sut = makeSUT(precision: .city)
        sut.fixes.result = .fix(fix(45.764, 4.835))

        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 15)

        XCTAssertEqual(sut.sender.calls.first?.latitude, 45.8)
        XCTAssertEqual(sut.sender.calls.first?.longitude, 4.8)
    }

    func test_update_atCoarsePrecision_dropsTheReadingAccuracy() async {
        let sut = makeSUT(precision: .neighborhood)
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 15)

        await move(sut, to: fix(48.95, 2.45, accuracy: 8), after: 10)

        XCTAssertEqual(sut.sender.calls.last, .update("c1", latitude: 48.95, longitude: 2.45, accuracy: nil,
                                                      device: LiveDeviceState(battery: 85, charging: false, network: .wifi)))
    }

    // MARK: - Rythme

    func test_update_movedFarEnough_afterTheMinimumInterval_isSent() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30)

        await move(sut, to: fix(48.851, 2.35, accuracy: 9), after: 6)

        XCTAssertEqual(sut.sender.calls.last, .update("c1", latitude: 48.851, longitude: 2.35, accuracy: 9,
                                                      device: LiveDeviceState(battery: 85, charging: false, network: .wifi)))
    }

    func test_update_tooSoon_isHeldBack() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30)

        await move(sut, to: fix(48.851, 2.35), after: 2)

        XCTAssertEqual(sut.sender.calls.count, 1)
    }

    func test_update_gpsNoise_isHeldBack_untilTheHeartbeat() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30)

        await move(sut, to: fix(48.85009, 2.35), after: 30)
        XCTAssertEqual(sut.sender.calls.count, 1)

        await move(sut, to: fix(48.85009, 2.35), after: 100)
        XCTAssertEqual(sut.sender.calls.count, 2)
    }

    func test_update_carriesThePhoneStateAsItIsNow() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 30)
        sut.battery.reading = BatteryReading(level: 41, charging: true, lowPower: false)

        await move(sut, to: fix(48.86, 2.35), after: 10)

        XCTAssertEqual(sut.sender.calls.last?.device, LiveDeviceState(battery: 40, charging: true, network: .wifi))
    }

    // MARK: - Fin

    func test_deadline_stopsTheShareAndReleasesTheDevice() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 15)

        await sut.wakes.fireLast()

        XCTAssertEqual(sut.sender.calls.last, .stop("c1"))
        XCTAssertNil(sut.sharer.shares["c1"])
        XCTAssertFalse(sut.fixes.isFollowing)
    }

    func test_stop_oneOfTwoShares_keepsFollowingForTheOther() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 15)
        _ = await sut.sharer.start(conversationId: "c2", durationMinutes: 15)

        sut.sharer.stop(conversationId: "c1")
        XCTAssertTrue(sut.fixes.isFollowing)

        await move(sut, to: fix(48.86, 2.35), after: 10)
        XCTAssertEqual(sut.sender.calls.last?.conversationId, "c2")

        sut.sharer.stop(conversationId: "c2")
        XCTAssertFalse(sut.fixes.isFollowing)
    }

    func test_stop_withoutAShare_sendsNothing() {
        let sut = makeSUT()

        sut.sharer.stop(conversationId: "c1")

        XCTAssertTrue(sut.sender.calls.isEmpty)
    }

    func test_afterStop_aNewPointIsNotPublished() async {
        let sut = makeSUT()
        _ = await sut.sharer.start(conversationId: "c1", durationMinutes: 15)
        sut.sharer.stop(conversationId: "c1")

        await move(sut, to: fix(48.9, 2.4), after: 10)

        XCTAssertEqual(sut.sender.calls.last, .stop("c1"))
    }
}

// MARK: - Doubles

@MainActor
final class FakeLiveShareBattery: BatteryDeviceReading {
    var isTrackable = true
    var deviceLabel: String? = "iPhone"
    var reading: BatteryReading?
    private(set) var monitoringEnabled = false
    let subject = PassthroughSubject<Void, Never>()

    nonisolated deinit {}

    init(reading: BatteryReading?) {
        self.reading = reading
    }

    func enableMonitoring() { monitoringEnabled = true }
    func disableMonitoring() { monitoringEnabled = false }
    func currentReading() -> BatteryReading? { reading }
    var changes: AnyPublisher<Void, Never> { subject.eraseToAnyPublisher() }
}

final class RecordingLiveLocationSender: LocationServiceProviding, @unchecked Sendable {
    enum Call: Equatable {
        case start(String, latitude: Double, longitude: Double, durationMinutes: Int, device: LiveDeviceState?)
        case update(String, latitude: Double, longitude: Double, accuracy: Double?, device: LiveDeviceState?)
        case stop(String)

        var conversationId: String {
            switch self {
            case .start(let id, _, _, _, _), .update(let id, _, _, _, _), .stop(let id): return id
            }
        }

        var latitude: Double? {
            switch self {
            case .start(_, let latitude, _, _, _), .update(_, let latitude, _, _, _): return latitude
            case .stop: return nil
            }
        }

        var longitude: Double? {
            switch self {
            case .start(_, _, let longitude, _, _), .update(_, _, let longitude, _, _): return longitude
            case .stop: return nil
            }
        }

        var device: LiveDeviceState? {
            switch self {
            case .start(_, _, _, _, let device), .update(_, _, _, _, let device): return device
            case .stop: return nil
            }
        }
    }

    let liveLocationStarted = PassthroughSubject<LiveLocationStartedEvent, Never>()
    let liveLocationUpdated = PassthroughSubject<LiveLocationUpdatedEvent, Never>()
    let liveLocationStopped = PassthroughSubject<LiveLocationStoppedEvent, Never>()
    private(set) var calls: [Call] = []

    func startLiveLocation(conversationId: String, latitude: Double, longitude: Double, durationMinutes: Int,
                           device: LiveDeviceState?) {
        calls.append(.start(conversationId, latitude: latitude, longitude: longitude,
                            durationMinutes: durationMinutes, device: device))
    }

    func updateLiveLocation(conversationId: String, latitude: Double, longitude: Double, altitude: Double?,
                            accuracy: Double?, speed: Double?, heading: Double?, device: LiveDeviceState?) {
        calls.append(.update(conversationId, latitude: latitude, longitude: longitude, accuracy: accuracy, device: device))
    }

    func stopLiveLocation(conversationId: String) {
        calls.append(.stop(conversationId))
    }
}
