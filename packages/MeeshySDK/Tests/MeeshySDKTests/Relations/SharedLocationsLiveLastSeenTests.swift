import Combine
import XCTest
@testable import MeeshySDK

/// #24976 — le dernier point d'un partage terminé reste sur ma carte, 7 jours, sur mon appareil seulement : jamais pour un
/// fantôme, jamais pour qui n'est plus mon ami, jamais devant une position plus récente.
@MainActor
final class SharedLocationsLiveLastSeenTests: XCTestCase {

    final class Clock: @unchecked Sendable {
        var now = Date(timeIntervalSince1970: 1_800_000_000)
    }

    actor Keeper: SharedLocationsKeeping {
        var lastSeen: [SharedLocationKept]
        init(lastSeen: [SharedLocationKept] = []) { self.lastSeen = lastSeen }
        func kept() async -> [SharedLocationKept] { [] }
        func keep(_ entries: [SharedLocationKept]) async {}
        func keptLastSeen() async -> [SharedLocationKept] { lastSeen }
        func keepLastSeen(_ entries: [SharedLocationKept]) async { lastSeen = entries }
    }

    private let t0 = Date(timeIntervalSince1970: 1_800_000_000)

    private func makeSUT(clock: Clock = Clock(), keeper: Keeper? = nil, friends: Set<String>? = nil,
                         served: @escaping SharedLocationsLive.Served = { _ in SharedLocationSnapshot(items: []) })
        -> SharedLocationsLive {
        SharedLocationsLive(viewerId: { "me" }, served: served,
                            changedEvents: Empty().eraseToAnyPublisher(), endedEvents: Empty().eraseToAnyPublisher(),
                            connected: Empty().eraseToAnyPublisher(), now: { clock.now }, keeper: keeper,
                            keepsLastSeenOf: { id in friends?.contains(id) ?? true })
    }

    private func live(_ userId: String = "awa", at offset: TimeInterval = 0) -> SharedLocationChanged {
        SharedLocationChanged(userId: userId, latitude: 48.85, longitude: 2.35, precision: .city, radiusMeters: 5000,
                              updatedAt: t0.addingTimeInterval(offset), expiresAt: t0.addingTimeInterval(offset + 3_600),
                              circle: .friend, motion: .walking)
    }

    func test_clear_anEndedShare_leavesItsLastPointOnTheMap_atTheServedPrecision() {
        let sut = makeSUT()
        sut.receive(live())
        let servedRadius = sut.byUser["awa"]?.radiusMeters

        sut.end(SharedLocationEnded(userId: "awa", reason: .stopped))

        XCTAssertNil(sut.byUser["awa"])
        let shown = sut.shownKnown
        XCTAssertEqual(shown.map(\.userId), ["awa"])
        XCTAssertEqual(shown.first?.latitude, 48.85)
        XCTAssertEqual(shown.first?.accuracy, servedRadius, "jamais plus fin que servi")
        XCTAssertEqual(shown.first?.at, t0, "daté de son propre instant")
    }

    func test_end_withoutAReason_leavesNothing_retraitFantomeOuBaisse() {
        let sut = makeSUT()
        sut.receive(live())

        sut.end(SharedLocationEnded(userId: "awa"))

        XCTAssertTrue(sut.shownKnown.isEmpty)
        XCTAssertNil(sut.lastSeen["awa"])
    }

    func test_endedEvent_decodesItsReason_andAnUnknownReasonKeepsNothing() throws {
        let stopped = try JSONDecoder().decode(SharedLocationEnded.self, from: Data(#"{"userId":"awa","reason":"stopped"}"#.utf8))
        let unknown = try JSONDecoder().decode(SharedLocationEnded.self, from: Data(#"{"userId":"awa","reason":"later"}"#.utf8))
        let legacy = try JSONDecoder().decode(SharedLocationEnded.self, from: Data(#"{"userId":"awa"}"#.utf8))

        XCTAssertEqual(stopped.reason, .stopped)
        XCTAssertNil(unknown.reason)
        XCTAssertNil(legacy.reason)
    }

    func test_expireDue_aShareReachingItsTerm_leavesItsLastPointToo() {
        let clock = Clock()
        let sut = makeSUT(clock: clock)
        sut.receive(live())

        clock.now = t0.addingTimeInterval(3_601)
        sut.expireDue()

        XCTAssertEqual(sut.shownKnown.map(\.userId), ["awa"])
    }

    func test_shownKnown_theLastPoint_goesOutAfterTheLocalCacheDuration() {
        let clock = Clock()
        let sut = makeSUT(clock: clock)
        sut.receive(live())
        sut.end(SharedLocationEnded(userId: "awa", reason: .stopped))

        clock.now = t0.addingTimeInterval(SharedLocationLastSeen.keptFor - 1)
        XCTAssertEqual(sut.shownKnown.map(\.userId), ["awa"])
        clock.now = t0.addingTimeInterval(SharedLocationLastSeen.keptFor)
        XCTAssertTrue(sut.shownKnown.isEmpty)
        XCTAssertEqual(SharedLocationLastSeen.keptFor, CachePolicy.lastSharedLocations.ttl)
    }

    func test_shownKnown_someoneNoLongerAFriend_isNeverShown() {
        let sut = makeSUT(friends: ["kofi"])
        sut.receive(live("awa"))
        sut.receive(live("kofi"))

        sut.end(SharedLocationEnded(userId: "awa", reason: .stopped))
        sut.end(SharedLocationEnded(userId: "kofi", reason: .stopped))

        XCTAssertEqual(sut.shownKnown.map(\.userId), ["kofi"])
    }

    func test_ghost_erasesTheLastPoint() async {
        let sut = makeSUT(served: { _ in
            SharedLocationSnapshot(items: [], ghosts: [SharedLocationGhost(userId: "awa", circle: .friend)])
        })
        sut.receive(live())
        sut.end(SharedLocationEnded(userId: "awa", reason: .stopped))

        await sut.catchUp(within: nil)

        XCTAssertNil(sut.lastSeen["awa"])
        XCTAssertTrue(sut.shownKnown.isEmpty)
    }

    func test_shownKnown_aNewerAnswer_winsOverTheLastPoint_andTheLiveShareWinsOverBoth() {
        let sut = makeSUT()
        sut.receive(live())
        sut.end(SharedLocationEnded(userId: "awa", reason: .stopped))
        sut.receiveKnown(LocationKnownPosition(userId: "awa", latitude: 1, longitude: 2, at: t0.addingTimeInterval(60)))

        XCTAssertEqual(sut.shownKnown.map(\.latitude), [1])

        sut.receive(live(at: 120))
        XCTAssertTrue(sut.shownKnown.isEmpty, "le direct gagne")
    }

    func test_theLastPoint_isKeptOnDisk_andRestoredAtLaunch() async {
        let keeper = Keeper()
        let first = makeSUT(keeper: keeper)
        await first.settled()
        first.receive(live())
        first.end(SharedLocationEnded(userId: "awa", reason: .stopped))
        await first.settled()

        let stored = await keeper.lastSeen
        XCTAssertEqual(stored.map(\.id), ["awa"])
        XCTAssertEqual(stored.first?.deadline, t0.addingTimeInterval(SharedLocationLastSeen.keptFor))

        let next = makeSUT(keeper: keeper)
        await next.settled()
        XCTAssertEqual(next.shownKnown.map(\.userId), ["awa"])
    }
}
