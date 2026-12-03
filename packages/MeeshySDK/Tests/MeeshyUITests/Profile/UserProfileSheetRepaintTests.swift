import Combine
import XCTest
import MeeshySDK
@testable import MeeshyUI

/// #9307 — la fiche OUVERTE d'un pair se repeint à `user:updated`, sans
/// relecture, et seulement quand l'annonce le désigne.
@MainActor
final class UserProfileSheetRepaintTests: XCTestCase {

    private func event(userId: String) throws -> UserUpdatedEvent {
        let json = #"{"userId":"\#(userId)","changes":{"displayName":"Bobby","firstName":null,"lastName":null,"username":"bobby","avatar":"https://cdn/new.png"}}"#
        return try JSONDecoder().decode(UserUpdatedEvent.self, from: Data(json.utf8))
    }

    func test_repaintedProfile_loadedPeerDesignated_takesTheNewNameAndPhoto() throws {
        let loaded = MeeshyUser(id: "u-bob", username: "bob", displayName: "Bob", bio: "salut",
                                avatar: "https://cdn/old.png")

        let repainted = try XCTUnwrap(UserProfileSheet.repaintedProfile(loaded, with: try event(userId: "u-bob")))
        let shown = ProfileSheetUser.from(user: repainted)

        XCTAssertEqual(shown.resolvedDisplayName, "Bobby")
        XCTAssertEqual(shown.username, "bobby")
        XCTAssertEqual(shown.avatarURL, "https://cdn/new.png")
        XCTAssertEqual(repainted.bio, "salut")
    }

    func test_repaintedProfile_otherPeer_isNil() throws {
        let loaded = MeeshyUser(id: "u-alice", username: "alice")
        XCTAssertNil(UserProfileSheet.repaintedProfile(loaded, with: try event(userId: "u-bob")))
    }

    // MARK: - Nom personnel (#21418)

    func test_shownContactName_otherPersonWithAName_isThatName() {
        let names = ContactNamesStub(names: ["u-bob": " Tonton Bob "])
        XCTAssertEqual(UserProfileSheet.shownContactName(userId: "u-bob", isCurrentUser: false, names: names), "Tonton Bob")
    }

    func test_shownContactName_ownSheet_isNilEvenWhenANameIsKept() {
        let names = ContactNamesStub(names: ["u-me": "Moi"])
        XCTAssertNil(UserProfileSheet.shownContactName(userId: "u-me", isCurrentUser: true, names: names))
    }

    func test_shownContactName_withoutANameOrAHost_isNil() {
        XCTAssertNil(UserProfileSheet.shownContactName(userId: "u-bob", isCurrentUser: false,
                                                       names: ContactNamesStub(names: ["u-bob": "  "])))
        XCTAssertNil(UserProfileSheet.shownContactName(userId: "u-bob", isCurrentUser: false, names: nil))
        XCTAssertNil(UserProfileSheet.shownContactName(userId: nil, isCurrentUser: false,
                                                       names: ContactNamesStub(names: ["u-bob": "Bob"])))
    }

    func test_repaintedProfile_notLoadedYet_isNil() throws {
        XCTAssertNil(UserProfileSheet.repaintedProfile(nil, with: try event(userId: "u-bob")))
    }

    /// #19388 — la ville que le serveur m'a servie se lit sur la fiche, et un repeint ne l'efface pas.
    func test_servedCity_isShown_andSurvivesARepaint() throws {
        let loaded = MeeshyUser(id: "u-bob", username: "bob", city: " Porto ")
        XCTAssertEqual(ProfileSheetUser.from(user: loaded).city, "Porto")
        let repainted = try XCTUnwrap(UserProfileSheet.repaintedProfile(loaded, with: try event(userId: "u-bob")))
        XCTAssertEqual(ProfileSheetUser.from(user: repainted).city, "Porto")
    }

    func test_noServedCity_noCityOnTheSheet() {
        XCTAssertNil(ProfileSheetUser.from(user: MeeshyUser(id: "u-bob", username: "bob")).city)
        XCTAssertNil(ProfileSheetUser.from(user: MeeshyUser(id: "u-bob", username: "bob", city: "  ")).city)
    }

    /// #19391 — l'accent qu'il a choisi se lit sur sa fiche, survit à un repeint, et une valeur hors liste n'est rien.
    func test_chosenAccent_isCarriedToTheSheet_andSurvivesARepaint() throws {
        let loaded = MeeshyUser(id: "u-bob", username: "bob", profileAccentColor: "#4ecdc4")
        XCTAssertEqual(ProfileSheetUser.from(user: loaded).profileAccentColor, "#4ECDC4")
        let repainted = try XCTUnwrap(UserProfileSheet.repaintedProfile(loaded, with: try event(userId: "u-bob")))
        XCTAssertEqual(ProfileSheetUser.from(user: repainted).profileAccentColor, "#4ECDC4")
        XCTAssertNil(ProfileSheetUser.from(user: MeeshyUser(id: "u-bob", username: "bob", profileAccentColor: "#123456")).profileAccentColor)
    }
}

@MainActor
private final class ContactNamesStub: ProfileContactNameProviding {
    private let names: [String: String]

    init(names: [String: String]) {
        self.names = names
    }

    nonisolated deinit {}

    var changes: AnyPublisher<Void, Never> { Empty<Void, Never>().eraseToAnyPublisher() }

    func contactName(for userId: String) -> String? { names[userId] }
}
