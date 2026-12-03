import XCTest
@testable import MeeshySDK

private final class MemorySleepPersistence: SleepStatePersisting, @unchecked Sendable {
    private let lock = NSLock()
    private var stored: [SleepState]

    init(_ states: [SleepState] = []) { stored = states }

    var saved: [SleepState] { lock.withLock { stored } }
    func load() -> [SleepState] { lock.withLock { stored } }
    func save(_ states: [SleepState]) { lock.withLock { stored = states } }
}

/// Le sommeil des autres, cache d'abord (#18740) : un état reçu REMPLACE celui tenu, `sleep:cleared` l'efface,
/// l'instantané fait foi, et rien ne s'affiche passé `expiresAt` — ni au rechargement du cache, ni après.
@MainActor
final class SleepStateStoreTests: XCTestCase {

    private let clock = Date(timeIntervalSince1970: 1_800_000_000)

    private func state(_ userId: String, _ value: SleepStateValue = .asleep, expiresIn: TimeInterval = 3_600) -> SleepState {
        SleepState(userId: userId, state: value, since: clock.addingTimeInterval(-600), source: .inferred,
                   expiresAt: clock.addingTimeInterval(expiresIn))
    }

    private func makeSUT(cached: [SleepState] = [], now: @escaping () -> Date) -> (SleepStateStore, MemorySleepPersistence) {
        let persistence = MemorySleepPersistence(cached)
        return (SleepStateStore(persistence: persistence, now: now), persistence)
    }

    private func makeSUT(cached: [SleepState] = []) -> (SleepStateStore, MemorySleepPersistence) {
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
        let (sut, persistence) = makeSUT(cached: [state("u1", .asleep)])
        sut.apply(SleepUpdated(userId: "u1", state: state("u1", .awake)))
        XCTAssertEqual(sut.state(for: "u1")?.state, .awake)
        XCTAssertEqual(persistence.saved, [state("u1", .awake)])
    }

    func test_applyUpdated_alreadyExpired_isNotShown() {
        let (sut, _) = makeSUT()
        sut.apply(SleepUpdated(userId: "u1", state: state("u1", expiresIn: -1)))
        XCTAssertNil(sut.state(for: "u1"))
    }

    func test_applyCleared_erasesTheState() {
        let (sut, persistence) = makeSUT(cached: [state("u1")])
        sut.apply(SleepCleared(userId: "u1"))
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
