import XCTest
@testable import MeeshySDK

private final class MemoryMotionPersistence: MotionStatePersisting, @unchecked Sendable {
    private let lock = NSLock()
    private var stored: [MotionState]

    init(_ states: [MotionState] = []) { stored = states }

    var saved: [MotionState] { lock.withLock { stored } }
    func load() -> [MotionState] { lock.withLock { stored } }
    func save(_ states: [MotionState]) { lock.withLock { stored = states } }
}

/// Le mode de déplacement des autres, cache d'abord (#18742) : un état reçu REMPLACE celui tenu, un mode inconnu
/// l'efface, `motion:cleared` l'efface, l'instantané fait foi, et rien ne s'affiche passé `expiresAt`.
@MainActor
final class MotionStateStoreTests: XCTestCase {

    private let clock = Date(timeIntervalSince1970: 1_800_000_000)

    private func state(_ userId: String, _ mode: MotionMode = .walking, expiresIn: TimeInterval = 1_200) -> MotionState {
        MotionState(userId: userId, mode: mode, since: clock.addingTimeInterval(-600), expiresAt: clock.addingTimeInterval(expiresIn))
    }

    private func makeSUT(cached: [MotionState] = [], now: @escaping () -> Date) -> (MotionStateStore, MemoryMotionPersistence) {
        let persistence = MemoryMotionPersistence(cached)
        return (MotionStateStore(persistence: persistence, now: now), persistence)
    }

    private func makeSUT(cached: [MotionState] = []) -> (MotionStateStore, MemoryMotionPersistence) {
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
        let (sut, persistence) = makeSUT(cached: [state("u1", .walking)])
        sut.apply(MotionUpdated(userId: "u1", state: state("u1", .automotive)))
        XCTAssertEqual(sut.state(for: "u1")?.mode, .automotive)
        XCTAssertEqual(persistence.saved, [state("u1", .automotive)])
    }

    func test_applyUpdated_anUnknownMode_removesTheHeldState() {
        let (sut, persistence) = makeSUT(cached: [state("u1", .cycling)])
        sut.apply(MotionUpdated(userId: "u1", state: nil))
        XCTAssertNil(sut.state(for: "u1"))
        XCTAssertTrue(persistence.saved.isEmpty)
    }

    func test_applyUpdated_alreadyExpired_isNotShown() {
        let (sut, _) = makeSUT()
        sut.apply(MotionUpdated(userId: "u1", state: state("u1", expiresIn: -1)))
        XCTAssertNil(sut.state(for: "u1"))
    }

    func test_applyCleared_erasesTheState() {
        let (sut, persistence) = makeSUT(cached: [state("u1")])
        sut.apply(MotionCleared(userId: "u1"))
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

    func test_drivingWarning_onlyForAServedCarState_thatHasNotExpired() {
        XCTAssertTrue(MotionDrivingWarning.shouldWarn(state("u1", .automotive), now: clock))
        XCTAssertFalse(MotionDrivingWarning.shouldWarn(state("u1", .automotive, expiresIn: -1), now: clock))
        XCTAssertFalse(MotionDrivingWarning.shouldWarn(state("u1", .transit), now: clock))
        XCTAssertFalse(MotionDrivingWarning.shouldWarn(state("u1", .stationary), now: clock))
        XCTAssertFalse(MotionDrivingWarning.shouldWarn(nil, now: clock))
    }
}
