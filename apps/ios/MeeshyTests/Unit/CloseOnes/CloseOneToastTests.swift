import XCTest
@testable import Meeshy

/// Ce qu'un centre annonce, retenu pour les témoins : le toast ne se pose pas, il se lit ici.
@MainActor
final class CloseOneAnnouncerSpy: CloseOneAnnouncing {
    private(set) var toasts: [CloseOneToast] = []

    nonisolated deinit {}

    func announce(_ toast: CloseOneToast) {
        toasts.append(toast)
    }
}

/// Le toucher d'une annonce mène là où l'on agit (#22045) : sa fiche, sa carte, ou notre conversation.
@MainActor
final class CloseOneToastTests: XCTestCase {

    nonisolated deinit {}

    private final class Opened {
        var profiles: [String] = []
        var maps: [PersonMapTarget] = []
        var conversations: [String] = []
        nonisolated deinit {}
    }

    private func makeOpener(_ opened: Opened) -> CloseOneToastOpener {
        CloseOneToastOpener(
            openProfile: { opened.profiles.append($0) },
            openMap: { opened.maps.append($0) },
            openConversation: { opened.conversations.append($0) }
        )
    }

    func test_open_aProfileAnnouncement_opensThePersonsProfile_andNothingElse() {
        let opened = Opened()

        makeOpener(opened).open(CloseOneToast(userId: "peer", name: "Awa", label: "Awa batterie faible", destination: .profile))

        XCTAssertEqual(opened.profiles, ["peer"])
        XCTAssertTrue(opened.maps.isEmpty)
        XCTAssertTrue(opened.conversations.isEmpty)
    }

    func test_open_aMapAnnouncement_opensThePersonsMap_withTheNameTheAnnouncementGave() {
        let opened = Opened()

        makeOpener(opened).open(CloseOneToast(userId: "peer", name: "Awa", label: "Chute détectée", destination: .map, isAlert: true))

        XCTAssertEqual(opened.maps, [PersonMapTarget(userId: "peer", displayName: "Awa")])
        XCTAssertTrue(opened.profiles.isEmpty)
        XCTAssertTrue(opened.conversations.isEmpty)
    }

    func test_open_aMapAnnouncementWithoutAName_stillOpensTheMap() {
        let opened = Opened()

        makeOpener(opened).open(CloseOneToast(userId: "peer", label: "Chute détectée", destination: .map))

        XCTAssertEqual(opened.maps, [PersonMapTarget(userId: "peer", displayName: "")])
    }

    func test_open_aConversationAnnouncement_opensOurConversation_andNothingElse() {
        let opened = Opened()

        makeOpener(opened).open(CloseOneToast(userId: "peer", name: "Awa", label: "Awa ne se sent pas bien",
                                              destination: .conversation, isAlert: true))

        XCTAssertEqual(opened.conversations, ["peer"])
        XCTAssertTrue(opened.profiles.isEmpty)
        XCTAssertTrue(opened.maps.isEmpty)
    }

    func test_mapRequests_aRequestIsServedOnce() {
        let requests = CloseOneMapRequests()
        let target = PersonMapTarget(userId: "peer", displayName: "Awa")

        requests.request(target)

        XCTAssertEqual(requests.consume(), target)
        XCTAssertNil(requests.consume())
    }
}
