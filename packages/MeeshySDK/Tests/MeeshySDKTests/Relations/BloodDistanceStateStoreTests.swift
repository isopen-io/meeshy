import XCTest
@testable import MeeshySDK

private final class MemoryBloodDistancePersistence: BloodDistancePersisting, @unchecked Sendable {
    private let lock = NSLock()
    private var stored: [BloodDistanceState]

    init(_ states: [BloodDistanceState] = []) { stored = states }

    var saved: [BloodDistanceState] { lock.withLock { stored } }
    func load() -> [BloodDistanceState] { lock.withLock { stored } }
    func save(_ states: [BloodDistanceState]) { lock.withLock { stored = states } }
}

/// La distance de mes Sangs, cache d'abord (#18752) : un état reçu REMPLACE celui tenu, un état illisible l'efface,
/// `blood-distance:cleared` l'efface, l'instantané fait foi, et rien ne s'affiche passé `expiresAt`.
@MainActor
final class BloodDistanceStateStoreTests: XCTestCase {

    private let clock = Date(timeIntervalSince1970: 1_800_000_000)

    private func state(_ userId: String, meters: Int = 3_200, expiresIn: TimeInterval = 1_200) -> BloodDistanceState {
        BloodDistanceState(userId: userId, distance: BloodDistanceValue(meters: meters, bucket: .km),
                           measuredAt: clock.addingTimeInterval(-600), expiresAt: clock.addingTimeInterval(expiresIn))
    }

    private func makeSUT(cached: [BloodDistanceState] = [], now: @escaping () -> Date) -> (BloodDistanceStateStore, MemoryBloodDistancePersistence) {
        let persistence = MemoryBloodDistancePersistence(cached)
        return (BloodDistanceStateStore(persistence: persistence, now: now), persistence)
    }

    private func makeSUT(cached: [BloodDistanceState] = []) -> (BloodDistanceStateStore, MemoryBloodDistancePersistence) {
        let clock = self.clock
        return makeSUT(cached: cached, now: { clock })
    }

    func test_init_servesTheCacheImmediately_andDropsWhatExpired_atRestToo() {
        let (sut, persistence) = makeSUT(cached: [state("u1"), state("u2", expiresIn: -1)])
        XCTAssertNotNil(sut.state(for: "u1"))
        XCTAssertNil(sut.state(for: "u2"))
        XCTAssertEqual(persistence.saved.map(\.userId), ["u1"])
    }

    func test_applyUpdated_replacesTheHeldState_andPersists() {
        let (sut, persistence) = makeSUT(cached: [state("u1", meters: 3_200)])
        sut.apply(BloodDistanceUpdated(userId: "u1", state: state("u1", meters: 12_000)))
        XCTAssertEqual(sut.state(for: "u1")?.distance.meters, 12_000)
        XCTAssertEqual(persistence.saved, [state("u1", meters: 12_000)])
    }

    func test_applyUpdated_anUnreadableState_removesTheHeldState() {
        let (sut, persistence) = makeSUT(cached: [state("u1")])
        sut.apply(BloodDistanceUpdated(userId: "u1", state: nil))
        XCTAssertNil(sut.state(for: "u1"))
        XCTAssertTrue(persistence.saved.isEmpty)
    }

    func test_applyUpdated_alreadyExpired_isNotShown() {
        let (sut, _) = makeSUT()
        sut.apply(BloodDistanceUpdated(userId: "u1", state: state("u1", expiresIn: -1)))
        XCTAssertNil(sut.state(for: "u1"))
    }

    func test_applyCleared_erasesTheState() {
        let (sut, persistence) = makeSUT(cached: [state("u1")])
        sut.apply(BloodDistanceCleared(userId: "u1"))
        XCTAssertNil(sut.state(for: "u1"))
        XCTAssertTrue(persistence.saved.isEmpty)
    }

    func test_stateFor_hidesAStateOnceItsExpiryHasPassed() {
        var now = clock
        let (sut, _) = makeSUT(cached: [state("u1", expiresIn: 60)], now: { now })
        XCTAssertNotNil(sut.state(for: "u1"))
        now = clock.addingTimeInterval(61)
        XCTAssertNil(sut.state(for: "u1"))
    }

    func test_reconcile_theSnapshotIsTheTruth_withoutWhatExpired() {
        let (sut, _) = makeSUT(cached: [state("u1")])
        sut.reconcile(with: [state("u2"), state("u3", expiresIn: -1)])
        XCTAssertNil(sut.state(for: "u1"))
        XCTAssertNotNil(sut.state(for: "u2"))
        XCTAssertNil(sut.states["u3"])
    }

    func test_reset_forgetsEverything_atRestToo() {
        let (sut, persistence) = makeSUT(cached: [state("u1")])
        sut.reset()
        XCTAssertTrue(sut.states.isEmpty)
        XCTAssertTrue(persistence.saved.isEmpty)
    }
}
