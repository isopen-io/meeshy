import XCTest
import MeeshySDK
@testable import Meeshy

/// Le rail de la carte unifiée (#21325, vues A1 et P1) : moi, puis les personnes dans l'ordre du rail, puis les
/// partages qui viennent de finir ; replié, il n'est plus qu'une poignée.
final class UnifiedMapRailModelTests: XCTestCase {

    func test_entries_meFirst_thenRailOrder_endedLast() {
        let entries = UnifiedMapRailModel.entries(rail: ["b", "a"], ended: ["z"], selected: nil)

        XCTAssertEqual(entries.map(\.id), [UnifiedMapRailModel.meId, "b", "a", "z"])
        XCTAssertEqual(entries.map(\.kind), [.me, .person, .person, .ended])
    }

    func test_entries_selected_marksOnlyThatPerson() {
        let entries = UnifiedMapRailModel.entries(rail: ["a", "b"], ended: [], selected: "b")

        XCTAssertEqual(entries.filter(\.isSelected).map(\.id), ["b"])
    }

    func test_entries_endedPersonSharingAgain_isListedOnceAsAPerson() {
        let entries = UnifiedMapRailModel.entries(rail: ["a"], ended: ["a"], selected: nil)

        XCTAssertEqual(entries.map(\.id), [UnifiedMapRailModel.meId, "a"])
        XCTAssertEqual(entries.last?.kind, .person)
    }

    func test_entries_selectedEndedPerson_isNeverMarked() {
        let entries = UnifiedMapRailModel.entries(rail: [], ended: ["z"], selected: "z")

        XCTAssertTrue(entries.filter(\.isSelected).isEmpty, "un partage fini n'a pas de fiche à choisir")
    }

    func test_handle_severalPeople_leadsWithTheFirstAndCountsTheOthers() {
        let handle = UnifiedMapRailModel.handle(rail: ["a", "b", "c", "d", "e"])

        XCTAssertEqual(handle, UnifiedMapRailHandle(leadId: "a", others: 4))
    }

    func test_handle_nobody_hasNoLead() {
        XCTAssertEqual(UnifiedMapRailModel.handle(rail: []), UnifiedMapRailHandle(leadId: nil, others: 0))
    }

    // MARK: - Mon profil, toujours en tête et choisi quand ma fiche est ouverte (#24115)

    func test_entries_myCardOpen_marksMyProfileOnly() {
        let entries = UnifiedMapRailModel.entries(rail: ["a"], ended: [], selected: UnifiedMapRailModel.meId)

        XCTAssertEqual(entries.filter(\.isSelected).map(\.kind), [.me])
    }

    func test_entries_nobodyOnTheMap_stillLeadsWithMe() {
        XCTAssertEqual(UnifiedMapRailModel.entries(rail: [], ended: [], selected: nil).map(\.kind), [.me])
    }

    // MARK: - Le nom : celui que je lui ai donné, sinon son nom affiché, sinon son pseudo (#24115)

    func test_configuredNames_keepTheAddressBookNameOfContactsOnMeeshyOnly() {
        let contacts = [
            contact(name: "Maman", userId: "u1"),
            contact(name: "Awa du sport", userId: "u1"),
            contact(name: "  ", userId: "u2"),
            contact(name: "Paul (bureau)", userId: nil),
        ]

        XCTAssertEqual(UnifiedMapConfiguredNames.byUser(contacts), ["u1": "Maman"])
    }

    func test_configuredPeople_renameOnlyThoseIConfigured_andKeepTheRest() async {
        let base = StubPeople(all: [
            "u1": CirclePerson(id: "u1", name: "Awa Diallo", username: "awa", avatarURL: "a"),
            "u2": CirclePerson(id: "u2", name: "lina", username: "lina", avatarURL: nil),
        ])
        let people = UnifiedMapConfiguredPeople(base: base, configured: { ["u1": "Maman", "u3": "Personne"] })

        let named = await people.people(for: ["u1", "u2"])

        XCTAssertEqual(named["u1"]?.name, "Maman")
        XCTAssertEqual(named["u1"]?.username, "awa", "seul le nom change")
        XCTAssertEqual(named["u1"]?.avatarURL, "a")
        XCTAssertEqual(named["u2"]?.name, "lina", "sans nom donné, le nom servi (affiché, sinon pseudo) reste")
        XCTAssertNil(named["u3"], "un nom donné ne fait pas apparaître une personne que la carte ne connaît pas")
    }

    // MARK: - Sur la carte : le nom en petit sous l'épingle, la batterie en haut à gauche (#24115)

    @MainActor
    func test_pinCaption_saysTheName_thenTheAgeOfALastKnownPosition() {
        XCTAssertEqual(LocationMapPinsLayer.caption(name: "Lina", stamp: nil), "Lina")
        XCTAssertEqual(LocationMapPinsLayer.caption(name: "Lina", stamp: "il y a 7 min"), "Lina · il y a 7 min")
        XCTAssertEqual(LocationMapPinsLayer.caption(name: nil, stamp: "il y a 7 min"), "il y a 7 min")
        XCTAssertNil(LocationMapPinsLayer.caption(name: " ", stamp: nil))
        XCTAssertNil(LocationMapPinsLayer.caption(name: nil, stamp: nil))
    }

    @MainActor
    func test_dressedPin_leavesTheTopLeftToTheBattery_motionGoesTopRight() {
        let centre = LocationMapPinsLayer.motionCenter(ring: nil, diameter: 44)
        XCTAssertGreaterThan(centre.x, 22, "côté fin")
        XCTAssertLessThan(centre.y, 22, "en haut")
    }

    private func contact(name: String, userId: String?) -> DirectoryContact {
        DirectoryContact(id: UUID().uuidString, contactKey: name, displayName: name, isOnMeeshy: userId != nil,
                         matchedUser: userId.map { MatchedContactUser(id: $0, username: "pseudo-\($0)") })
    }
}

private struct StubPeople: CirclePeopleResolving {
    let all: [String: CirclePerson]

    func people(for ids: [String]) async -> [String: CirclePerson] {
        all.filter { ids.contains($0.key) }
    }

    // MARK: - Les amis dont je connais la dernière position (#24949)

    func test_entries_listKnownFriends_afterLivePeople_beforeEndedShares() {
        let entries = UnifiedMapRailModel.entries(rail: ["a"], known: ["k1", "k2"], ended: ["z"], selected: nil)

        XCTAssertEqual(entries.map(\.id), [UnifiedMapRailModel.meId, "a", "k1", "k2", "z"])
        XCTAssertEqual(entries.map(\.kind), [.me, .person, .known, .known, .ended])
    }

    func test_entries_aFriendSeenLive_orListedTwice_appearsOnce_andAKnownOneIsNotAnEndedShare() {
        let entries = UnifiedMapRailModel.entries(rail: ["a"], known: ["a", "k", "k"], ended: ["k"], selected: nil)

        XCTAssertEqual(entries.map(\.id), [UnifiedMapRailModel.meId, "a", "k"])
        XCTAssertEqual(entries.last?.kind, .known)
    }

    func test_entries_aKnownFriendIsChosen_whenTheirCardIsOpen() {
        let entries = UnifiedMapRailModel.entries(rail: ["a"], known: ["k"], ended: [], selected: "k")

        XCTAssertEqual(entries.filter(\.isSelected).map(\.id), ["k"])
    }

    func test_knownOrder_putsTheMostRecentPositionFirst_andIsStableForTheSameInstant() {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let known = [
            LocationKnownPosition(userId: "old", latitude: 1, longitude: 1, at: now.addingTimeInterval(-7_200)),
            LocationKnownPosition(userId: "b", latitude: 1, longitude: 1, at: now),
            LocationKnownPosition(userId: "a", latitude: 1, longitude: 1, at: now),
        ]

        XCTAssertEqual(UnifiedMapRailModel.knownOrder(known), ["a", "b", "old"])
    }

}

/// #24949 — ce que le rail peint et ouvre pour un ami dont je connais la dernière position.
@MainActor
final class UnifiedMapRailKnownFriendTests: XCTestCase {

    func test_knownFaces_sayWhoAndSinceWhen() {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let pin = LocationKnownPin(id: "k", name: "Mina", avatarURL: nil, latitude: 1, longitude: 2,
                                   at: now.addingTimeInterval(-10_800))

        let face = UnifiedMapPersonFace.known([pin], now: now)["k"]

        XCTAssertEqual(face?.name, "Mina")
        XCTAssertEqual(face?.spoken, LocationKnownWording.spoken(name: "Mina", age: LocationKnownAge.text(since: pin.at, now: now)))
    }

    func test_railCell_aKnownFriendHasItsOwnIdentifier() {
        XCTAssertEqual(UnifiedMapRailCell.identifier(of: .known), "unifiedMap.rail.known")
        XCTAssertEqual(UnifiedMapRailCell.identifier(of: .me), "unifiedMap.rail.me")
        XCTAssertEqual(UnifiedMapRailCell.identifier(of: .person), UnifiedMapRailCell.identifier(of: .ended))
    }

    func test_screen_fliesToTheKnownPosition_andOpensTheFriendsCard() throws {
        let screen = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/UnifiedMap/UnifiedMapScreen.swift"))

        XCTAssertTrue(screen.contains("onKnown: { chooseKnown($0) }"))
        XCTAssertTrue(screen.contains("camera.knownChosen("))
        XCTAssertTrue(screen.contains("actions.sheet = .known(userId: userId)"))
        XCTAssertTrue(screen.contains("UnifiedMapRailModel.knownOrder(knownLive.shownKnown)"))
    }
}
