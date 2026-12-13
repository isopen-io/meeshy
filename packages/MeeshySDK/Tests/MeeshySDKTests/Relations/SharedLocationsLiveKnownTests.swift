import Combine
import XCTest
@testable import MeeshySDK

/// La dernière position connue chez moi (« Tu es où ? », #23175) : une réponse la pose, le rattrapage du monde fait foi,
/// et une personne présente en direct ne se peint jamais deux fois.
@MainActor
final class SharedLocationsLiveKnownTests: XCTestCase {

    private let t0 = Date(timeIntervalSince1970: 1_800_000_000)

    private func makeSUT(served: @escaping SharedLocationsLive.Served = { _ in SharedLocationSnapshot(items: []) })
        -> SharedLocationsLive {
        SharedLocationsLive(viewerId: { "me" }, served: served,
                            changedEvents: Empty().eraseToAnyPublisher(), endedEvents: Empty().eraseToAnyPublisher(),
                            connected: Empty().eraseToAnyPublisher(), now: { [t0] in t0 })
    }

    private func known(_ userId: String, at offset: TimeInterval = 0, latitude: Double = 45) -> LocationKnownPosition {
        LocationKnownPosition(userId: userId, latitude: latitude, longitude: 4, at: t0.addingTimeInterval(offset))
    }

    private func live(_ userId: String) -> SharedLocationChanged {
        SharedLocationChanged(userId: userId, latitude: 48, longitude: 2, precision: .exact, radiusMeters: 10,
                              updatedAt: t0, expiresAt: t0.addingTimeInterval(3_600))
    }

    func test_receiveKnown_posesThePosition_butNeverMine() {
        let sut = makeSUT()

        sut.receiveKnown(known("awa"))
        sut.receiveKnown(known("me"))

        XCTAssertEqual(sut.shownKnown.map(\.userId), ["awa"])
    }

    func test_receiveKnown_anOlderAnswer_doesNotReplaceANewerOne() {
        let sut = makeSUT()
        sut.receiveKnown(known("awa", at: 60, latitude: 46))

        sut.receiveKnown(known("awa", at: 0, latitude: 40))

        XCTAssertEqual(sut.known["awa"]?.latitude, 46)
    }

    func test_shownKnown_aPersonSharingLive_isNotPaintedTwice() {
        let sut = makeSUT()
        sut.receiveKnown(known("awa"))
        sut.receiveKnown(known("kofi"))

        sut.receive(live("awa"))

        XCTAssertEqual(sut.shownKnown.map(\.userId), ["kofi"], "le partage en direct gagne")
        sut.clear("awa")
        XCTAssertEqual(sut.shownKnown.map(\.userId), ["awa", "kofi"], "la fin du direct rend la position connue")
    }

    func test_worldCatchUp_isAuthoritative_onKnownPositions() async {
        let sut = makeSUT(served: { [t0] _ in
            SharedLocationSnapshot(items: [], known: [LocationKnownPosition(userId: "kofi", latitude: 1, longitude: 2, at: t0)])
        })
        sut.receiveKnown(known("awa"))

        await sut.catchUp(within: nil)

        XCTAssertEqual(sut.shownKnown.map(\.userId), ["kofi"], "ce que la passerelle ne sert plus s'efface")
    }

    func test_boundedCatchUp_neverRemovesAKnownPosition() async {
        let sut = makeSUT(served: { _ in SharedLocationSnapshot(items: []) })
        sut.receiveKnown(known("awa"))

        await sut.catchUp(within: SharedLocationBounds(minLongitude: 2, minLatitude: 48, maxLongitude: 3, maxLatitude: 49))

        XCTAssertEqual(sut.shownKnown.map(\.userId), ["awa"])
    }

    func test_clearKnown_removesIt() {
        let sut = makeSUT()
        sut.receiveKnown(known("awa"))

        sut.clearKnown("awa")

        XCTAssertTrue(sut.shownKnown.isEmpty)
    }
}
