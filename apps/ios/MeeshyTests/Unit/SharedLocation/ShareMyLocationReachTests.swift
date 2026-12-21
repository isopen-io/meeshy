import XCTest
import MeeshySDK
@testable import Meeshy

/// Qui reçoit ma position SUR LA CARTE, et qui seulement DANS NOTRE CONVERSATION (#25032) : la loi d'accès n'ouvre la
/// carte qu'à partir d'Ami, donc une personne trouvée sur la plateforme hors de mes cercles la reçoit en conversation.
@MainActor
final class ShareMyLocationReachTests: XCTestCase {

    func test_recipient_reachesTheMapByDefault() {
        XCTAssertEqual(ShareMyLocationRecipient(userId: "a", name: "Awa", circle: .friend).reach, .map)
    }

    func test_split_separatesTheMapFromTheConversation_inTheOrderGiven() {
        let chosen = [
            ShareMyLocationRecipient(userId: "a", name: "Awa", circle: .friend),
            ShareMyLocationRecipient(userId: "p", name: "Kofi", circle: nil, reach: .conversation),
            ShareMyLocationRecipient(userId: "b", name: "Bob", circle: .blood),
        ]

        let split = ShareMyLocationTargets.split(chosen)

        XCTAssertEqual(split.map, ["a", "b"])
        XCTAssertEqual(split.conversation, ["p"])
    }

    func test_platform_namesThePersonByDisplayName_elseUsername_andReachesTheConversation() {
        let named = ShareMyLocationRecipient.platform(
            UserSearchResult(id: "u1", username: "kofi", displayName: "Kofi A.", avatar: "https://a/k.png"), me: "me")
        let bare = ShareMyLocationRecipient.platform(UserSearchResult(id: "u2", username: "zora"), me: "me")

        XCTAssertEqual(named?.name, "Kofi A.")
        XCTAssertEqual(named?.username, "kofi")
        XCTAssertEqual(named?.avatarURL, "https://a/k.png")
        XCTAssertEqual(named?.reach, .conversation)
        XCTAssertNil(named?.circle)
        XCTAssertEqual(bare?.name, "zora")
    }

    func test_platform_neverOffersMeToMyself() {
        XCTAssertNil(ShareMyLocationRecipient.platform(UserSearchResult(id: "ME", username: "moi"), me: "me"))
    }

    func test_platform_waitsForTwoCharacters() {
        XCTAssertFalse(ShareMyLocationPlatformSearch.searches(" z "))
        XCTAssertTrue(ShareMyLocationPlatformSearch.searches("zo"))
    }
}
