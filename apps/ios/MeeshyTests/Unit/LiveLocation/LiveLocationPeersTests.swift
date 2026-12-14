import MeeshySDK
import XCTest
@testable import Meeshy

/// #23887 — ce que je vois des positions en direct des autres membres de la conversation.
@MainActor
final class LiveLocationPeersTests: XCTestCase {

    private static let now = Date(timeIntervalSince1970: 1_797_238_800)

    private func session(_ userId: String, name: String? = nil, startedAgo: TimeInterval = 600,
                         updatedAgo: TimeInterval = 10, expiresIn: TimeInterval = 3_000) -> ActiveLiveLocation {
        ActiveLiveLocation(userId: userId, username: name ?? userId, latitude: 45.76, longitude: 4.83,
                           expiresAt: Self.now.addingTimeInterval(expiresIn),
                           startedAt: Self.now.addingTimeInterval(-startedAgo),
                           lastUpdated: Self.now.addingTimeInterval(-updatedAgo))
    }

    // MARK: Qui se montre

    func test_visible_leavesOutMyOwnShare() {
        let shown = LiveLocationPeers.visible([session("me"), session("alice")], me: "me", isEndToEnd: false,
                                              now: Self.now)
        XCTAssertEqual(shown.map(\.userId), ["alice"])
    }

    /// L'arrêt peut se perdre avec la socket : une session échue ne se montre plus.
    func test_visible_leavesOutAnExpiredSession() {
        let shown = LiveLocationPeers.visible([session("alice", expiresIn: -1), session("bob")], me: "me",
                                              isEndToEnd: false, now: Self.now)
        XCTAssertEqual(shown.map(\.userId), ["bob"])
    }

    func test_visible_inAnEndToEndConversation_showsNobody() {
        XCTAssertTrue(LiveLocationPeers.visible([session("alice")], me: "me", isEndToEnd: true, now: Self.now).isEmpty)
    }

    func test_visible_ordersByWhoStartedFirst() {
        let shown = LiveLocationPeers.visible([session("bob", startedAgo: 60), session("alice", startedAgo: 900)],
                                              me: nil, isEndToEnd: false, now: Self.now)
        XCTAssertEqual(shown.map(\.userId), ["alice", "bob"])
    }

    // MARK: La pastille

    func test_pill_withNobody_isAbsent() {
        XCTAssertNil(LiveLocationPeersCopy.pill(names: []))
    }

    func test_pill_withOnePerson_namesThem() {
        XCTAssertTrue(LiveLocationPeersCopy.pill(names: ["Alice"])?.contains("Alice") == true)
    }

    func test_pill_withSeveralPeople_countsThem() {
        let pill = LiveLocationPeersCopy.pill(names: ["Alice", "Bob", "Chloé"])
        XCTAssertTrue(pill?.contains("3") == true, pill ?? "nil")
        XCTAssertFalse(pill?.contains("Alice") == true)
    }

    // MARK: L'âge du point

    /// Un appareil immobile publie encore toutes les deux minutes : un silence de plus de cinq minutes dit qu'il ne
    /// publie plus.
    func test_isStale_afterFiveMinutesOfSilence() {
        XCTAssertFalse(LiveLocationPeers.isStale(session("alice", updatedAgo: 120), now: Self.now))
        XCTAssertFalse(LiveLocationPeers.isStale(session("alice", updatedAgo: 300), now: Self.now))
        XCTAssertTrue(LiveLocationPeers.isStale(session("alice", updatedAgo: 301), now: Self.now))
    }

    func test_freshness_saysWhenTheLocationIsOld() {
        let fresh = LiveLocationPeersCopy.freshness(of: session("alice", updatedAgo: 30), now: Self.now)
        let stale = LiveLocationPeersCopy.freshness(of: session("alice", updatedAgo: 900), now: Self.now)
        XCTAssertNotEqual(fresh, stale)
        XCTAssertFalse(fresh.isEmpty)
    }

    // MARK: La carte

    func test_pin_carriesThePersonAndTheirLastPoint() {
        let pin = LiveLocationPeers.pin(session("alice", name: "Alice Martin"))
        XCTAssertEqual(pin.id, "alice")
        XCTAssertEqual(pin.name, "Alice Martin")
        XCTAssertEqual(pin.initials, "AM")
        XCTAssertEqual(pin.latitude, 45.76)
        XCTAssertEqual(pin.longitude, 4.83)
        XCTAssertEqual(pin.updatedAt, Self.now.addingTimeInterval(-10))
    }

    /// La carte se recadre quand les PERSONNES changent, jamais à chaque point.
    func test_focusToken_changesWithThePeople_notWithTheirPoints() {
        var moved = session("alice")
        moved.latitude = 48.85
        XCTAssertEqual(LiveLocationPeers.focusToken([session("alice"), session("bob")]),
                       LiveLocationPeers.focusToken([session("bob"), moved]))
        XCTAssertNotEqual(LiveLocationPeers.focusToken([session("alice")]),
                          LiveLocationPeers.focusToken([session("alice"), session("bob")]))
    }
}
