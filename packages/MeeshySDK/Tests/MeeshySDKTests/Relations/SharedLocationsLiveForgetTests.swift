import Combine
import XCTest
@testable import MeeshySDK

/// #24979 — fantôme, blocage, baisse de cercle : ce que je savais de la position de la personne jusque-là s'efface, et
/// rien ne le ramène (ni le disque, ni une réponse tardive), tant qu'elle ne me repartage pas.
@MainActor
final class SharedLocationsLiveForgetTests: XCTestCase {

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

    private func makeSUT(clock: Clock = Clock(), keeper: Keeper? = nil,
                         forgottenEvents: AnyPublisher<SharedLocationForgotten, Never> = Empty().eraseToAnyPublisher(),
                         served: @escaping SharedLocationsLive.Served = { _ in SharedLocationSnapshot(items: []) })
        -> SharedLocationsLive {
        SharedLocationsLive(viewerId: { "me" }, served: served,
                            changedEvents: Empty().eraseToAnyPublisher(), endedEvents: Empty().eraseToAnyPublisher(),
                            forgottenEvents: forgottenEvents,
                            connected: Empty().eraseToAnyPublisher(), now: { clock.now }, keeper: keeper)
    }

    private func live(_ userId: String = "awa", at offset: TimeInterval = 0) -> SharedLocationChanged {
        SharedLocationChanged(userId: userId, latitude: 48.85, longitude: 2.35, precision: .city, radiusMeters: 5000,
                              updatedAt: t0.addingTimeInterval(offset), expiresAt: t0.addingTimeInterval(offset + 3_600),
                              circle: .friend)
    }

    private func forgotten(_ userId: String = "awa", at offset: TimeInterval) -> SharedLocationForgotten {
        SharedLocationForgotten(userId: userId, at: t0.addingTimeInterval(offset))
    }

    func test_catchUp_forgotten_erasesTheLastPointAndTheKnownPosition() async {
        let sut = makeSUT(served: { [t0] _ in
            SharedLocationSnapshot(items: [], forgotten: [SharedLocationForgotten(userId: "awa", at: t0.addingTimeInterval(600))])
        })
        sut.receive(live())
        sut.end(SharedLocationEnded(userId: "awa", reason: .stopped))
        sut.receiveKnown(LocationKnownPosition(userId: "awa", latitude: 1, longitude: 2, at: t0.addingTimeInterval(60)))
        XCTAssertEqual(sut.shownKnown.map(\.userId), ["awa"])

        await sut.catchUp(within: nil)

        XCTAssertNil(sut.lastSeen["awa"])
        XCTAssertNil(sut.known["awa"])
        XCTAssertTrue(sut.shownKnown.isEmpty)
    }

    func test_catchUp_forgotten_neverErasesAPositionServedLive() async {
        let sut = makeSUT(served: { [t0] _ in
            SharedLocationSnapshot(items: [SharedLocationChanged(userId: "awa", latitude: 48.85, longitude: 2.35,
                                                                 precision: .city, radiusMeters: 5000, updatedAt: t0,
                                                                 expiresAt: t0.addingTimeInterval(3_600))],
                                   forgotten: [SharedLocationForgotten(userId: "awa", at: t0.addingTimeInterval(600))])
        })

        await sut.catchUp(within: nil)

        XCTAssertNotNil(sut.byUser["awa"], "une position servie vient d'un partage qui me la redonne")
    }

    func test_whatComesAfterTheForget_stays_aNewShareIsKnownAgain() {
        let sut = makeSUT()
        sut.forgetUntil(forgotten(at: 600))

        sut.receive(live(at: 1_200))
        sut.end(SharedLocationEnded(userId: "awa", reason: .stopped))
        sut.receiveKnown(LocationKnownPosition(userId: "kofi", latitude: 1, longitude: 2, at: t0))

        XCTAssertNotNil(sut.lastSeen["awa"])
        XCTAssertEqual(Set(sut.shownKnown.map(\.userId)), ["awa", "kofi"])
    }

    func test_aLateAnswerFromBeforeTheForget_isNotKept() {
        let sut = makeSUT()
        sut.forgetUntil(forgotten(at: 600))

        sut.receiveKnown(LocationKnownPosition(userId: "awa", latitude: 1, longitude: 2, at: t0.addingTimeInterval(60)))

        XCTAssertNil(sut.known["awa"])
    }

    func test_aShareFromBeforeTheForget_endingNow_leavesNoTrace() {
        let sut = makeSUT()
        sut.receive(live())
        sut.forgetUntil(forgotten(at: 600))

        sut.end(SharedLocationEnded(userId: "awa", reason: .stopped))

        XCTAssertNil(sut.lastSeen["awa"])
    }

    func test_theLiveEvent_forTheAuthorOfTheGesture_removesTheLivePositionToo() async {
        let events = PassthroughSubject<SharedLocationForgotten, Never>()
        let sut = makeSUT(forgottenEvents: events.eraseToAnyPublisher())
        sut.receive(live())

        events.send(forgotten(at: 600))
        let gone = expectation(description: "position retirée")
        let watch = sut.$byUser.sink { if $0["awa"] == nil { gone.fulfill() } }
        await fulfillment(of: [gone], timeout: 2)
        watch.cancel()

        XCTAssertTrue(sut.shownKnown.isEmpty, "et sans laisser de trace")
    }

    func test_theLiveEvent_keepsALivePositionNewerThanTheForget() {
        let sut = makeSUT()
        sut.receive(live(at: 1_200))

        sut.forget(forgotten(at: 600))

        XCTAssertNotNil(sut.byUser["awa"])
    }

    func test_theForget_reachesTheDisk_andTheTraceIsNotRestoredAgain() async {
        let keeper = Keeper()
        let first = makeSUT(keeper: keeper)
        await first.settled()
        first.receive(live())
        first.end(SharedLocationEnded(userId: "awa", reason: .stopped))
        await first.settled()
        let kept = await keeper.lastSeen
        XCTAssertEqual(kept.map(\.id), ["awa"])

        first.forget(forgotten(at: 600))
        await first.settled()

        let stored = await keeper.lastSeen
        XCTAssertTrue(stored.isEmpty)
    }

    func test_snapshot_decodesForgotten_andSkipsAnUnreadableEntry() throws {
        let json = #"{"items":[],"forgotten":[{"userId":"awa","at":"2027-01-15T08:00:00.000Z"},{"userId":"","at":"x"}]}"#
        let snapshot = try JSONDecoder().decode(SharedLocationSnapshot.self, from: Data(json.utf8))

        XCTAssertEqual(snapshot.forgotten.map(\.userId), ["awa"])
        XCTAssertEqual(snapshot.forgotten.first?.at, WireDate.date(from: "2027-01-15T08:00:00.000Z"))
    }

    func test_snapshot_fromAnEarlierServer_forgetsNothing() throws {
        let snapshot = try JSONDecoder().decode(SharedLocationSnapshot.self, from: Data(#"{"items":[]}"#.utf8))
        XCTAssertTrue(snapshot.forgotten.isEmpty)
    }
}
