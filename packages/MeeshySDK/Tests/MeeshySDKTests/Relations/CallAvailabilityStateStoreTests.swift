import XCTest
@testable import MeeshySDK

private final class MemoryCallAvailabilityPersistence: CallAvailabilityStatePersisting, @unchecked Sendable {
    private let lock = NSLock()
    private var stored: [CallAvailabilityState]

    init(_ states: [CallAvailabilityState] = []) { stored = states }

    var saved: [CallAvailabilityState] { lock.withLock { stored } }
    func load() -> [CallAvailabilityState] { lock.withLock { stored } }
    func save(_ states: [CallAvailabilityState]) { lock.withLock { stored = states } }
}

/// « Dispo pour un appel » de mes Amis, cache d'abord (#18743) : `call-availability:updated` REMPLACE l'état tenu, un
/// état illisible l'efface, `call-availability:cleared` l'efface, l'instantané fait foi, et rien ne s'affiche passé
/// `until` — l'expiration n'émet rien.
@MainActor
final class CallAvailabilityStateStoreTests: XCTestCase {

    private let clock = Date(timeIntervalSince1970: 1_800_000_000)

    private func state(_ userId: String, sinceAgo: TimeInterval = 600, untilIn: TimeInterval = 3_000) -> CallAvailabilityState {
        CallAvailabilityState(userId: userId, since: clock.addingTimeInterval(-sinceAgo), until: clock.addingTimeInterval(untilIn))
    }

    private func makeSUT(cached: [CallAvailabilityState] = [], now: @escaping () -> Date)
        -> (CallAvailabilityStateStore, MemoryCallAvailabilityPersistence) {
        let persistence = MemoryCallAvailabilityPersistence(cached)
        return (CallAvailabilityStateStore(persistence: persistence, now: now), persistence)
    }

    private func makeSUT(cached: [CallAvailabilityState] = []) -> (CallAvailabilityStateStore, MemoryCallAvailabilityPersistence) {
        let clock = self.clock
        return makeSUT(cached: cached, now: { clock })
    }

    func test_init_cachedStates_servedImmediately_andExpiredDroppedAtRest() {
        let (sut, persistence) = makeSUT(cached: [state("u1"), state("u2", untilIn: -1)])
        XCTAssertNotNil(sut.state(for: "u1"))
        XCTAssertNil(sut.state(for: "u2"))
        XCTAssertEqual(persistence.saved.map(\.userId), ["u1"])
    }

    func test_apply_updatedState_replacesTheHeldOne_andPersists() {
        let (sut, persistence) = makeSUT(cached: [state("u1", untilIn: 600)])
        sut.apply(CallAvailabilityUpdated(userId: "u1", state: state("u1", untilIn: 3_000)))
        XCTAssertEqual(sut.state(for: "u1"), state("u1", untilIn: 3_000))
        XCTAssertEqual(persistence.saved, [state("u1", untilIn: 3_000)])
    }

    func test_apply_unreadableState_erasesTheHeldOne() {
        let (sut, persistence) = makeSUT(cached: [state("u1")])
        sut.apply(CallAvailabilityUpdated(userId: "u1", state: nil))
        XCTAssertNil(sut.state(for: "u1"))
        XCTAssertTrue(persistence.saved.isEmpty)
    }

    func test_apply_alreadyExpired_isNotShown() {
        let (sut, _) = makeSUT()
        sut.apply(CallAvailabilityUpdated(userId: "u1", state: state("u1", untilIn: -1)))
        XCTAssertNil(sut.state(for: "u1"))
        XCTAssertNil(sut.states["u1"])
    }

    func test_clear_heldState_erasesIt() {
        let (sut, persistence) = makeSUT(cached: [state("u1"), state("u2")])
        sut.clear(userId: "u1")
        XCTAssertNil(sut.state(for: "u1"))
        XCTAssertEqual(persistence.saved.map(\.userId), ["u2"])
    }

    func test_stateFor_untilPassed_hidesTheState_silently() {
        var now = clock
        let (sut, _) = makeSUT(cached: [state("u1", untilIn: 60)], now: { now })
        XCTAssertNotNil(sut.state(for: "u1"))
        now = clock.addingTimeInterval(60)
        XCTAssertNil(sut.state(for: "u1"))
    }

    func test_reconcile_snapshot_isTheTruth_withoutWhatExpired() {
        let (sut, persistence) = makeSUT(cached: [state("u1")])
        sut.reconcile(with: [state("u2"), state("u3", untilIn: -1)])
        XCTAssertNil(sut.state(for: "u1"))
        XCTAssertNotNil(sut.state(for: "u2"))
        XCTAssertNil(sut.states["u3"])
        XCTAssertEqual(persistence.saved.map(\.userId), ["u2"])
    }

    func test_reconcile_duplicateUser_keepsTheLatestUntil() {
        let (sut, _) = makeSUT()
        sut.reconcile(with: [state("u1", untilIn: 600), state("u1", untilIn: 1_200)])
        XCTAssertEqual(sut.state(for: "u1")?.until, clock.addingTimeInterval(1_200))
    }

    func test_reset_forgetsEverything_atRestToo() {
        let (sut, persistence) = makeSUT(cached: [state("u1")])
        sut.reset()
        XCTAssertTrue(sut.states.isEmpty)
        XCTAssertTrue(persistence.saved.isEmpty)
    }

    func test_userDefaultsPersistence_roundTrips_andRemovesTheKeyWhenEmpty() throws {
        let suite = "me.meeshy.tests.callAvailability.\(UUID().uuidString)"
        defer { UserDefaults().removePersistentDomain(forName: suite) }
        let persistence = UserDefaultsCallAvailabilityStatePersistence(suiteName: suite)
        persistence.save([state("u1")])
        XCTAssertEqual(persistence.load(), [state("u1")])
        persistence.save([])
        XCTAssertTrue(persistence.load().isEmpty)
        XCTAssertNil(UserDefaults(suiteName: suite)?.data(forKey: "me.meeshy.callAvailability.states"))
    }
}
