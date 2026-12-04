import XCTest
@testable import MeeshySDK

private final class MemoryDailyActivityPersistence: DailyActivityStatePersisting, @unchecked Sendable {
    private let lock = NSLock()
    private var stored: [DailyActivityState]

    init(_ states: [DailyActivityState] = []) { stored = states }

    var saved: [DailyActivityState] { lock.withLock { stored } }
    func load() -> [DailyActivityState] { lock.withLock { stored } }
    func save(_ states: [DailyActivityState]) { lock.withLock { stored = states } }
}

/// Les pas du jour de mes Sangs, cache d'abord (#18750) : `activity:updated` REMPLACE l'état tenu, un état illisible
/// l'efface, `activity:cleared` l'efface, l'instantané fait foi, rien ne s'affiche passé `expiresAt`, et le cache au
/// repos est exclu de la sauvegarde iCloud.
@MainActor
final class DailyActivityStateStoreTests: XCTestCase {

    private let clock = Date(timeIntervalSince1970: 1_800_000_000)

    private func state(_ userId: String, steps: Int = 6_400, expiresIn: TimeInterval = 3_600) -> DailyActivityState {
        DailyActivityState(userId: userId, day: "2027-01-15", steps: steps, distanceMeters: 4_200,
                           updatedAt: clock.addingTimeInterval(-600), expiresAt: clock.addingTimeInterval(expiresIn))
    }

    private func makeSUT(cached: [DailyActivityState] = []) -> (DailyActivityStateStore, MemoryDailyActivityPersistence) {
        let persistence = MemoryDailyActivityPersistence(cached)
        let clock = self.clock
        return (DailyActivityStateStore(persistence: persistence, now: { clock }), persistence)
    }

    func test_init_cachedStates_servedImmediately_andExpiredDroppedAtRest() {
        let (sut, persistence) = makeSUT(cached: [state("u1"), state("u2", expiresIn: -1)])
        XCTAssertNotNil(sut.state(for: "u1"))
        XCTAssertNil(sut.state(for: "u2"))
        XCTAssertEqual(persistence.saved.map(\.userId), ["u1"])
    }

    func test_apply_updatedState_replacesTheHeldOne_andPersists() {
        let (sut, persistence) = makeSUT(cached: [state("u1", steps: 1_000)])
        sut.apply(DailyActivityUpdated(userId: "u1", state: state("u1", steps: 6_400)))
        XCTAssertEqual(sut.state(for: "u1")?.steps, 6_400)
        XCTAssertEqual(persistence.saved, [state("u1", steps: 6_400)])
    }

    func test_apply_unreadableState_erasesTheHeldOne() {
        let (sut, persistence) = makeSUT(cached: [state("u1")])
        sut.apply(DailyActivityUpdated(userId: "u1", state: nil))
        XCTAssertNil(sut.state(for: "u1"))
        XCTAssertTrue(persistence.saved.isEmpty)
    }

    func test_apply_alreadyExpired_isNotShown() {
        let (sut, _) = makeSUT()
        sut.apply(DailyActivityUpdated(userId: "u1", state: state("u1", expiresIn: -1)))
        XCTAssertNil(sut.state(for: "u1"))
    }

    func test_clear_erasesTheState() {
        let (sut, persistence) = makeSUT(cached: [state("u1"), state("u2")])
        sut.clear(userId: "u1")
        XCTAssertNil(sut.state(for: "u1"))
        XCTAssertEqual(persistence.saved.map(\.userId), ["u2"])
    }

    func test_reconcile_theSnapshotIsTheTruth() {
        let (sut, _) = makeSUT(cached: [state("u1"), state("u2")])
        sut.reconcile(with: [state("u2", steps: 9_000), state("u3", expiresIn: -1)])
        XCTAssertNil(sut.state(for: "u1"))
        XCTAssertEqual(sut.state(for: "u2")?.steps, 9_000)
        XCTAssertNil(sut.state(for: "u3"))
    }

    func test_reset_forgetsEverything() {
        let (sut, persistence) = makeSUT(cached: [state("u1")])
        sut.reset()
        XCTAssertTrue(sut.states.isEmpty)
        XCTAssertTrue(persistence.saved.isEmpty)
    }

    func test_filePersistence_roundTrips_andIsExcludedFromBackup() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let persistence = FileDailyActivityStatePersistence(directory: directory)

        persistence.save([state("u1")])

        XCTAssertEqual(persistence.load(), [state("u1")])
        XCTAssertTrue(persistence.isExcludedFromBackup, "règle 5.1.3(ii) : aucune donnée de santé dans iCloud")
        persistence.save([])
        XCTAssertEqual(persistence.load(), [])
    }
}
