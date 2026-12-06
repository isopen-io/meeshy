import XCTest
@testable import MeeshySDK

private final class MemoryBatteryPersistence: BatteryStatePersisting, @unchecked Sendable {
    private let lock = NSLock()
    private var stored: [BatteryReaderState]

    init(_ states: [BatteryReaderState] = []) { stored = states }

    private var storedAnswers: [BatteryReaderState] = []

    var saved: [BatteryReaderState] { lock.withLock { stored } }
    var savedAnswers: [BatteryReaderState] { lock.withLock { storedAnswers } }
    func load() -> [BatteryReaderState] { lock.withLock { stored } }
    func save(_ states: [BatteryReaderState]) { lock.withLock { stored = states } }
    func loadAnswered() -> [BatteryReaderState] { lock.withLock { storedAnswers } }
    func saveAnswered(_ states: [BatteryReaderState]) { lock.withLock { storedAnswers = states } }
}

private final class StepClock: @unchecked Sendable {
    var now: Date
    init(_ now: Date) { self.now = now }
}

/// L'état de la batterie des autres, cache d'abord (#14147) : servi tout de suite, effacé par `battery:cleared`,
/// jamais au-delà du TTL du contrat.
@MainActor
final class BatteryStateStoreTests: XCTestCase {

    private let clock = Date(timeIntervalSince1970: 1_000_000)

    private func state(_ userId: String, level: Int = 20, at offset: TimeInterval = 0) -> BatteryReaderState {
        BatteryReaderState(userId: userId, phase: .low, level: level, charging: false, lowPower: false,
                           measuredAt: clock.addingTimeInterval(offset))
    }

    private func makeSUT(cached: [BatteryReaderState] = []) -> (BatteryStateStore, MemoryBatteryPersistence) {
        let persistence = MemoryBatteryPersistence(cached)
        let clock = self.clock
        return (BatteryStateStore(persistence: persistence, now: { clock }), persistence)
    }

    func test_init_servesTheCacheImmediately_withoutWhatExpired() {
        let (sut, _) = makeSUT(cached: [state("u1"), state("u2", at: -BatteryContract.stateTtl - 10)])
        XCTAssertEqual(sut.state(for: "u1")?.level, 20)
        XCTAssertNil(sut.state(for: "u2"))
    }

    func test_changed_storesAndPersists() {
        let (sut, persistence) = makeSUT()
        sut.apply(BatteryChanged(userId: "u1", state: state("u1", level: 10)))
        XCTAssertEqual(sut.state(for: "u1")?.level, 10)
        XCTAssertEqual(persistence.saved.map(\.userId), ["u1"])
    }

    func test_changed_olderThanTheHeldReading_isIgnored() {
        let (sut, _) = makeSUT(cached: [state("u1", level: 10, at: 0)])
        sut.apply(BatteryChanged(userId: "u1", state: state("u1", level: 25, at: -60)))
        XCTAssertEqual(sut.state(for: "u1")?.level, 10)
    }

    func test_cleared_erasesTheState() {
        let (sut, persistence) = makeSUT(cached: [state("u1")])
        sut.apply(BatteryCleared(userId: "u1"))
        XCTAssertNil(sut.state(for: "u1"))
        XCTAssertTrue(persistence.saved.isEmpty)
    }

    func test_reconcile_theSnapshotIsTheTruth() {
        let (sut, _) = makeSUT(cached: [state("u1"), state("u2")])
        sut.reconcile(with: [state("u2", level: 5), state("u3")])
        XCTAssertNil(sut.state(for: "u1"))
        XCTAssertEqual(sut.state(for: "u2")?.level, 5)
        XCTAssertNotNil(sut.state(for: "u3"))
    }

    func test_reset_forgetsEverything() {
        let (sut, persistence) = makeSUT(cached: [state("u1")])
        sut.reset()
        XCTAssertTrue(sut.states.isEmpty)
        XCTAssertTrue(persistence.saved.isEmpty)
    }

    // MARK: - Niveau répondu (« Tu as la charge ? »)

    private func makeClockedSUT() -> (BatteryStateStore, MemoryBatteryPersistence, StepClock) {
        let persistence = MemoryBatteryPersistence()
        let clock = StepClock(self.clock)
        return (BatteryStateStore(persistence: persistence, now: { clock.now }), persistence, clock)
    }

    func test_reconcile_answeredLevelAbsentFromSnapshot_staysOnTheAvatar() {
        let (sut, _, _) = makeClockedSUT()
        sut.applyAnswered(state("u1", level: 64))
        sut.reconcile(with: [])
        XCTAssertEqual(sut.state(for: "u1")?.level, 64)
    }

    func test_cleared_answeredLevelWithinHold_staysOnTheAvatar() {
        let (sut, _, _) = makeClockedSUT()
        sut.applyAnswered(state("u1", level: 64))
        sut.apply(BatteryCleared(userId: "u1"))
        XCTAssertEqual(sut.state(for: "u1")?.level, 64)
    }

    func test_replace_withNothing_keepsTheAnsweredLevel() {
        let (sut, _, _) = makeClockedSUT()
        sut.applyAnswered(state("u1", level: 64))
        sut.replace(userId: "u1", with: nil)
        XCTAssertEqual(sut.state(for: "u1")?.level, 64)
    }

    func test_reconcile_fresherStateForThatUser_replacesTheAnsweredLevel() {
        let (sut, _, _) = makeClockedSUT()
        sut.applyAnswered(state("u1", level: 64))
        sut.reconcile(with: [state("u1", level: 12, at: 60)])
        XCTAssertEqual(sut.state(for: "u1")?.level, 12)
        sut.reconcile(with: [])
        XCTAssertNil(sut.state(for: "u1"))
    }

    func test_reconcile_olderStateForThatUser_keepsTheAnsweredLevel() {
        let (sut, _, _) = makeClockedSUT()
        sut.applyAnswered(state("u1", level: 64))
        sut.reconcile(with: [state("u1", level: 12, at: -60)])
        XCTAssertEqual(sut.state(for: "u1")?.level, 64)
    }

    func test_changed_fresherState_releasesTheAnsweredLevel() {
        let (sut, _, _) = makeClockedSUT()
        sut.applyAnswered(state("u1", level: 64))
        sut.apply(BatteryChanged(userId: "u1", state: state("u1", level: 18, at: 30)))
        sut.apply(BatteryCleared(userId: "u1"))
        XCTAssertNil(sut.state(for: "u1"))
    }

    func test_reconcile_answeredLevelPastThirtyMinutes_isErased() {
        let (sut, _, clock) = makeClockedSUT()
        sut.applyAnswered(state("u1", level: 64))
        clock.now = self.clock.addingTimeInterval(BatteryStateStore.answeredHold - 1)
        sut.reconcile(with: [])
        XCTAssertEqual(sut.state(for: "u1")?.level, 64)
        clock.now = self.clock.addingTimeInterval(BatteryStateStore.answeredHold + 1)
        XCTAssertNil(sut.state(for: "u1"))
        sut.reconcile(with: [])
        XCTAssertNil(sut.states["u1"])
    }

    func test_init_answeredLevelSurvivesAColdStart_thenAResync() {
        let (first, persistence, _) = makeClockedSUT()
        first.applyAnswered(state("u1", level: 64))
        let clock = self.clock
        let relaunched = BatteryStateStore(persistence: persistence, now: { clock })
        relaunched.reconcile(with: [])
        XCTAssertEqual(relaunched.state(for: "u1")?.level, 64)
        XCTAssertEqual(persistence.savedAnswers.map(\.userId), ["u1"])
    }

    func test_reset_forgetsTheAnsweredLevelToo() {
        let (sut, persistence, _) = makeClockedSUT()
        sut.applyAnswered(state("u1", level: 64))
        sut.reset()
        sut.reconcile(with: [])
        XCTAssertNil(sut.state(for: "u1"))
        XCTAssertTrue(persistence.savedAnswers.isEmpty)
    }
}
