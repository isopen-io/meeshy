import XCTest
import Foundation
import MeeshySDK
@testable import MeeshyUI

/// Quitter une communauté ne fait sortir de ses conversations que si elle les garde — privée ou désactivée
/// (`communityGuardsItsSalons`, `@meeshy/shared/utils/community-salons`). La confirmation dit ce que le serveur fait (#18139).
@MainActor
final class CommunityLeaveCopyTests: XCTestCase {

    private static let languages = ["fr", "en", "de", "es", "pt-BR", "it", "ar"]

    func test_keepsConversations_publicAndActive_true() {
        XCTAssertTrue(CommunityLeaveCopy.keepsConversations(isPrivate: false, isActive: true))
    }

    func test_keepsConversations_privateOrDeactivated_false() {
        XCTAssertFalse(CommunityLeaveCopy.keepsConversations(isPrivate: true, isActive: true))
        XCTAssertFalse(CommunityLeaveCopy.keepsConversations(isPrivate: false, isActive: false))
    }

    func test_keepsConversations_readsTheCommunity() {
        let open = MeeshyCommunity(id: "c1", identifier: "open", name: "Open", isPrivate: false, isActive: true)
        let closed = MeeshyCommunity(id: "c2", identifier: "closed", name: "Closed", isPrivate: true, isActive: true)
        XCTAssertTrue(CommunityLeaveCopy.keepsConversations(of: open))
        XCTAssertFalse(CommunityLeaveCopy.keepsConversations(of: closed))
    }

    func test_keepsConversationsMessage_isTranslatedInTheSevenLanguages_andNeverPromisesTheLoss() throws {
        for code in Self.languages {
            let path = try XCTUnwrap(Bundle.module.path(forResource: code, ofType: "lproj"), code)
            let bundle = try XCTUnwrap(Bundle(path: path))
            let value = bundle.localizedString(forKey: "community.leave.confirm.keepsConversations", value: "∅", table: nil)
            XCTAssertNotEqual(value, "∅", code)
            XCTAssertNotEqual(value, "community.leave.confirm.keepsConversations", code)
        }
    }
}
