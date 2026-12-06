import XCTest
@testable import MeeshySDK

private final class MemoryUnwellPersistence: UnwellStatePersisting, @unchecked Sendable {
    private let lock = NSLock()
    private var stored: [UnwellState]

    init(_ states: [UnwellState] = []) { stored = states }

    var saved: [UnwellState] { lock.withLock { stored } }
    func load() -> [UnwellState] { lock.withLock { stored } }
    func save(_ states: [UnwellState]) { lock.withLock { stored = states } }
}

/// « Ne se sent pas bien » de mes Sangs, cache d'abord (#18749) : `unwell:declared` REMPLACE l'état tenu, un état
/// illisible l'efface, `unwell:cleared` l'efface, l'instantané fait foi, et rien ne s'affiche passé `expiresAt`.
@MainActor
final class UnwellStateStoreTests: XCTestCase {

    private let clock = Date(timeIntervalSince1970: 1_800_000_000)

    private func state(_ userId: String, sinceAgo: TimeInterval = 600, expiresIn: TimeInterval = 3_600) -> UnwellState {
        UnwellState(userId: userId, since: clock.addingTimeInterval(-sinceAgo), expiresAt: clock.addingTimeInterval(expiresIn))
    }

    private func makeSUT(cached: [UnwellState] = [], now: @escaping () -> Date) -> (UnwellStateStore, MemoryUnwellPersistence) {
        let persistence = MemoryUnwellPersistence(cached)
        return (UnwellStateStore(persistence: persistence, now: now), persistence)
    }

    private func makeSUT(cached: [UnwellState] = []) -> (UnwellStateStore, MemoryUnwellPersistence) {
        let clock = self.clock
        return makeSUT(cached: cached, now: { clock })
    }

    func test_init_cachedStates_servedImmediately_andExpiredDroppedAtRest() {
        let (sut, persistence) = makeSUT(cached: [state("u1"), state("u2", expiresIn: -1)])
        XCTAssertNotNil(sut.state(for: "u1"))
        XCTAssertNil(sut.state(for: "u2"))
        XCTAssertEqual(persistence.saved.map(\.userId), ["u1"])
    }

    func test_apply_declaredState_replacesTheHeldOne_andPersists() {
        let (sut, persistence) = makeSUT(cached: [state("u1", sinceAgo: 3_000)])
        sut.apply(UnwellDeclared(userId: "u1", state: state("u1", sinceAgo: 60)))
        XCTAssertEqual(sut.state(for: "u1"), state("u1", sinceAgo: 60))
        XCTAssertEqual(persistence.saved, [state("u1", sinceAgo: 60)])
    }

    func test_apply_unreadableState_erasesTheHeldOne() {
        let (sut, persistence) = makeSUT(cached: [state("u1")])
        sut.apply(UnwellDeclared(userId: "u1", state: nil))
        XCTAssertNil(sut.state(for: "u1"))
        XCTAssertTrue(persistence.saved.isEmpty)
    }

    func test_apply_alreadyExpired_isNotShown() {
        let (sut, _) = makeSUT()
        sut.apply(UnwellDeclared(userId: "u1", state: state("u1", expiresIn: -1)))
        XCTAssertNil(sut.state(for: "u1"))
        XCTAssertNil(sut.states["u1"])
    }

    func test_clear_heldState_erasesIt() {
        let (sut, persistence) = makeSUT(cached: [state("u1"), state("u2")])
        sut.clear(userId: "u1")
        XCTAssertNil(sut.state(for: "u1"))
        XCTAssertEqual(persistence.saved.map(\.userId), ["u2"])
    }

    func test_stateFor_expiryPassed_hidesTheState() {
        var now = clock
        let (sut, _) = makeSUT(cached: [state("u1", expiresIn: 60)], now: { now })
        XCTAssertNotNil(sut.state(for: "u1"))
        now = clock.addingTimeInterval(60)
        XCTAssertNil(sut.state(for: "u1"))
    }

    func test_reconcile_snapshot_isTheTruth_withoutWhatExpired() {
        let (sut, persistence) = makeSUT(cached: [state("u1")])
        sut.reconcile(with: [state("u2"), state("u3", expiresIn: -1)])
        XCTAssertNil(sut.state(for: "u1"))
        XCTAssertNotNil(sut.state(for: "u2"))
        XCTAssertNil(sut.states["u3"])
        XCTAssertEqual(persistence.saved.map(\.userId), ["u2"])
    }

    func test_reconcile_duplicateUser_keepsTheLatestExpiry() {
        let (sut, _) = makeSUT()
        sut.reconcile(with: [state("u1", expiresIn: 600), state("u1", expiresIn: 1_200)])
        XCTAssertEqual(sut.state(for: "u1")?.expiresAt, clock.addingTimeInterval(1_200))
    }

    func test_reset_forgetsEverything_atRestToo() {
        let (sut, persistence) = makeSUT(cached: [state("u1")])
        sut.reset()
        XCTAssertTrue(sut.states.isEmpty)
        XCTAssertTrue(persistence.saved.isEmpty)
    }

    func test_userDefaultsPersistence_roundTrips_andRemovesTheKeyWhenEmpty() throws {
        let suite = "me.meeshy.tests.unwell.\(UUID().uuidString)"
        defer { UserDefaults().removePersistentDomain(forName: suite) }
        let persistence = UserDefaultsUnwellStatePersistence(suiteName: suite)
        persistence.save([state("u1")])
        XCTAssertEqual(persistence.load(), [state("u1")])
        persistence.save([])
        XCTAssertTrue(persistence.load().isEmpty)
        XCTAssertNil(UserDefaults(suiteName: suite)?.data(forKey: "me.meeshy.unwell.states"))
    }
}
