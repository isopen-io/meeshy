import XCTest
import Combine
@testable import MeeshySDK

private final class MemoryLocalTimePersistence: LocalTimeStatePersisting, @unchecked Sendable {
    private let lock = NSLock()
    private var stored: [LocalTimeState]

    init(_ states: [LocalTimeState] = []) { stored = states }

    var saved: [LocalTimeState] { lock.withLock { stored } }
    func load() -> [LocalTimeState] { lock.withLock { stored } }
    func save(_ states: [LocalTimeState]) { lock.withLock { stored = states } }
}

/// Les fuseaux des autres, cache d'abord (#18739) : un dictionnaire `userId → timeZone`. `local-time:updated` remplace
/// ou ajoute, `local-time:cleared` retire, l'instantané fait foi, et rien ne survit au compte.
@MainActor
final class LocalTimeStateStoreTests: XCTestCase {

    private func state(_ userId: String, _ timeZone: String) -> LocalTimeState {
        LocalTimeState(userId: userId, timeZone: timeZone)
    }

    private func makeSUT(cached: [LocalTimeState] = []) -> (LocalTimeStateStore, MemoryLocalTimePersistence) {
        let persistence = MemoryLocalTimePersistence(cached)
        return (LocalTimeStateStore(persistence: persistence), persistence)
    }

    func test_init_servesTheCacheImmediately() {
        let (sut, _) = makeSUT(cached: [state("u1", "Asia/Tokyo")])
        XCTAssertEqual(sut.timeZone(for: "u1"), "Asia/Tokyo")
        XCTAssertNil(sut.timeZone(for: "u2"))
    }

    func test_applyUpdated_addsThenReplacesTheEntry_andPersistsIt() {
        let (sut, persistence) = makeSUT()
        sut.apply(LocalTimeUpdated(userId: "u1", state: state("u1", "Europe/Paris")))
        XCTAssertEqual(sut.timeZone(for: "u1"), "Europe/Paris")

        sut.apply(LocalTimeUpdated(userId: "u1", state: state("u1", "Asia/Tokyo")))
        XCTAssertEqual(sut.zones, ["u1": "Asia/Tokyo"])
        XCTAssertEqual(persistence.saved, [state("u1", "Asia/Tokyo")])
    }

    func test_applyCleared_removesTheEntry_atRestToo() {
        let (sut, persistence) = makeSUT(cached: [state("u1", "Asia/Tokyo"), state("u2", "Europe/Paris")])
        sut.apply(LocalTimeCleared(userId: "u1"))
        XCTAssertNil(sut.timeZone(for: "u1"))
        XCTAssertEqual(persistence.saved, [state("u2", "Europe/Paris")])
    }

    func test_reconcile_theSnapshotIsTheTruth() {
        let (sut, _) = makeSUT(cached: [state("u1", "Asia/Tokyo"), state("u2", "Europe/Paris")])
        sut.reconcile(with: [state("u2", "America/New_York"), state("u3", "Africa/Dakar")])
        XCTAssertEqual(sut.zones, ["u2": "America/New_York", "u3": "Africa/Dakar"])
    }

    func test_anUnchangedEvent_publishesNothing() {
        let (sut, _) = makeSUT(cached: [state("u1", "Asia/Tokyo")])
        var publications = 0
        let subscription = sut.$zones.dropFirst().sink { _ in publications += 1 }
        sut.apply(LocalTimeUpdated(userId: "u1", state: state("u1", "Asia/Tokyo")))
        sut.apply(LocalTimeCleared(userId: "nobody"))
        subscription.cancel()
        XCTAssertEqual(publications, 0)
    }

    func test_reset_forgetsEverything_atRestToo() {
        let (sut, persistence) = makeSUT(cached: [state("u1", "Asia/Tokyo")])
        sut.reset()
        XCTAssertTrue(sut.zones.isEmpty)
        XCTAssertTrue(persistence.saved.isEmpty)
    }
}
