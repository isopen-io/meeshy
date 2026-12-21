import XCTest
import SwiftUI
@testable import MeeshySDK
@testable import MeeshyUI

/// #23243 — une surface qui n'a que l'identifiant d'une personne dessine le contour que le client connaît, celui
/// servi l'emportant ; et l'avatar de groupe d'une bannière n'emprunte jamais le contour de l'acteur.
@MainActor
final class MeeshyKnownIdentityTests: XCTestCase {

    private static let ember = ServedProfileDecorItem(pack: "meeshy-rings", item: "ember", origin: .builtin)
    private static let filet = ServedProfileDecorItem(pack: "contours-essentiels", item: "filet", origin: .builtin)

    private func makeCache(knowing people: [KnownPerson] = []) -> KnownPeopleCache {
        let cache = KnownPeopleCache(fileURL: nil, capacity: 100)
        cache.waitUntilRestored()
        cache.remember(people)
        return cache
    }

    private func event(_ json: String) throws -> SocketNotificationEvent {
        try JSONDecoder().decode(SocketNotificationEvent.self, from: Data(json.utf8))
    }

    func test_ring_onlyAnIdentifier_drawsTheRingTheClientKnows() {
        let cache = makeCache(knowing: [KnownPerson(id: "u1", name: "Ama", username: "ama", avatarURL: nil, ring: Self.ember)])

        XCTAssertEqual(MeeshyKnownIdentity<EmptyView>.ring(for: "u1", served: nil, in: cache), Self.ember)
    }

    func test_ring_servedRing_winsOverTheKnownOne() {
        let cache = makeCache(knowing: [KnownPerson(id: "u1", name: "Ama", username: "ama", avatarURL: nil, ring: Self.ember)])

        XCTAssertEqual(MeeshyKnownIdentity<EmptyView>.ring(for: "u1", served: Self.filet, in: cache), Self.filet)
    }

    func test_ring_unknownPersonOrNoIdentifier_drawsNoRing() {
        let cache = makeCache()

        XCTAssertNil(MeeshyKnownIdentity<EmptyView>.ring(for: "stranger", served: nil, in: cache))
        XCTAssertNil(MeeshyKnownIdentity<EmptyView>.ring(for: nil, served: nil, in: cache))
        XCTAssertNil(MeeshyKnownIdentity<EmptyView>.ring(for: "", served: nil, in: cache))
    }

    func test_actorId_directBanner_isTheActor() throws {
        let direct = try event(#"{"id":"n1","userId":"me","type":"new_message","content":"Salut","actor":{"id":"a1","displayName":"Ama"},"context":{"conversationType":"direct"}}"#)

        XCTAssertEqual(NotificationToastView.actorId(of: direct), "a1")
    }

    func test_actorId_groupAvatarShown_drawsNoActorRing() throws {
        let group = try event(#"{"id":"n2","userId":"me","type":"new_message","content":"Salut","actor":{"id":"a1","displayName":"Ama"},"context":{"conversationType":"group","conversationAvatar":"g.jpg"}}"#)

        XCTAssertNil(NotificationToastView.actorId(of: group))
    }
}
