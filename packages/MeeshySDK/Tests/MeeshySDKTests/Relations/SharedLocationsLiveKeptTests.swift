import Combine
import XCTest
@testable import MeeshySDK

/// #24912 — la position qu'on me partage se garde sur le disque, chiffrée, le temps du partage seulement : la fiche et la
/// carte la peignent au démarrage à froid, jamais au-delà de son échéance, et une fin ou un rattrapage l'effacent.
@MainActor
final class SharedLocationsLiveKeptTests: XCTestCase {

    final class Clock: @unchecked Sendable {
        var now = Date(timeIntervalSince1970: 1_800_000_000)
    }

    actor Keeper: SharedLocationsKeeping {
        var stored: [SharedLocationKept]
        init(_ stored: [SharedLocationKept] = []) { self.stored = stored }
        func kept() async -> [SharedLocationKept] { stored }
        func keep(_ entries: [SharedLocationKept]) async { stored = entries }
    }

    private let t0 = Date(timeIntervalSince1970: 1_800_000_000)

    private func makeSut(keeper: Keeper, clock: Clock = Clock(), viewer: String = "me",
                         snapshot: @escaping SharedLocationsLive.Snapshot = { _ in [] }) -> SharedLocationsLive {
        SharedLocationsLive(
            viewerId: { viewer },
            served: { bounds in try await SharedLocationSnapshot(items: snapshot(bounds)) },
            changedEvents: Empty().eraseToAnyPublisher(),
            endedEvents: Empty().eraseToAnyPublisher(),
            connected: Empty().eraseToAnyPublisher(),
            now: { clock.now },
            keeper: keeper
        )
    }

    private func served(_ userId: String = "alice", at offset: TimeInterval = 0,
                        lifetime: TimeInterval = 3600) -> SharedLocationChanged {
        SharedLocationChanged(
            userId: userId, latitude: 48.85, longitude: 2.35, precision: .exact, radiusMeters: 50,
            updatedAt: t0.addingTimeInterval(offset), expiresAt: t0.addingTimeInterval(offset + lifetime),
            circle: .friend, motion: .walking,
            arrival: SharedLocationArrival(arrivesAt: t0.addingTimeInterval(600), remainingMeters: 1200)
        )
    }

    private func kept(_ userId: String = "alice", deadline offset: TimeInterval) -> SharedLocationKept {
        SharedLocationKept(userId: userId, entry: SharedLocationEntry(
            latitude: 45.76, longitude: 4.83, precision: .city, radiusMeters: 8000,
            updatedAt: t0.addingTimeInterval(-60), deadline: t0.addingTimeInterval(offset), circle: .close
        ))
    }

    func test_receive_positionServed_isKeptWithItsDeadline() async {
        let keeper = Keeper()
        let sut = makeSut(keeper: keeper)

        sut.receive(served("alice", lifetime: 900))
        await sut.settled()

        let stored = await keeper.stored
        XCTAssertEqual(stored.map(\.id), ["alice"])
        XCTAssertEqual(stored.first?.entry, sut.byUser["alice"])
        XCTAssertEqual(stored.first?.deadline, t0.addingTimeInterval(900))
    }

    func test_init_keptPositionStillShared_isServedBeforeAnyNetwork() async {
        let sut = makeSut(keeper: Keeper([kept("alice", deadline: 600)]))

        await sut.settled()

        XCTAssertEqual(sut.byUser["alice"]?.latitude, 45.76)
        XCTAssertEqual(sut.byUser["alice"]?.circle, .close)
    }

    func test_init_keptPositionPastItsDeadline_isNeverServed() async {
        let keeper = Keeper([kept("alice", deadline: -1)])
        let sut = makeSut(keeper: keeper)

        await sut.settled()

        XCTAssertNil(sut.byUser["alice"])
    }

    func test_init_viewersOwnKeptPosition_isNeverServed() async {
        let sut = makeSut(keeper: Keeper([kept("me", deadline: 600)]))

        await sut.settled()

        XCTAssertNil(sut.byUser["me"])
    }

    func test_init_positionReceivedBeforeTheKeptOneIsRead_wins() async {
        let sut = makeSut(keeper: Keeper([kept("alice", deadline: 600)]))

        sut.receive(served("alice"))
        await sut.settled()

        XCTAssertEqual(sut.byUser["alice"]?.latitude, 48.85)
    }

    func test_init_shareEndedBeforeTheKeptOneIsRead_staysEnded() async {
        let keeper = Keeper([kept("alice", deadline: 600)])
        let sut = makeSut(keeper: keeper)

        sut.clear("alice")
        await sut.settled()

        XCTAssertNil(sut.byUser["alice"])
        let stored = await keeper.stored
        XCTAssertEqual(stored.map(\.id), [])
    }

    func test_clear_endedShare_isErasedFromTheDisk() async {
        let keeper = Keeper()
        let sut = makeSut(keeper: keeper)
        sut.receive(served("alice"))
        await sut.settled()

        sut.clear("alice")
        await sut.settled()

        let stored = await keeper.stored
        XCTAssertEqual(stored.map(\.id), [])
    }

    func test_kept_roundTrip_keepsEveryServedField() throws {
        let entry = SharedLocationEntry(
            latitude: 1, longitude: 2, precision: .exact, radiusMeters: 50, updatedAt: t0, deadline: t0.addingTimeInterval(60),
            circle: .friend, motion: .walking,
            arrival: SharedLocationArrival(arrivesAt: t0.addingTimeInterval(600), remainingMeters: 1200)
        )
        let data = try JSONEncoder().encode(SharedLocationKept(userId: "alice", entry: entry))

        let decoded = try JSONDecoder().decode(SharedLocationKept.self, from: data)

        XCTAssertEqual(decoded.entry, entry)
        XCTAssertEqual(decoded.id, "alice")
    }
}
