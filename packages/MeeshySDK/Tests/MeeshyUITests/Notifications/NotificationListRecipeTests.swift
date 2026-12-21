import XCTest
@testable import MeeshyUI

/// La cloche suit le kit (#25399) : le compte des non lues vit SUR la puce
/// « Non lues » et nulle part ailleurs, et chaque vide a une sortie.
@MainActor
final class NotificationListRecipeTests: XCTestCase {

    func test_chipCount_puceNonLuesAvecNonLues_porteLeCompte() {
        XCTAssertEqual(NotificationListRecipe.chipCount(for: .unread, unreadCount: 7), 7)
    }

    func test_chipCount_puceNonLuesSansNonLue_neRendRien() {
        XCTAssertNil(NotificationListRecipe.chipCount(for: .unread, unreadCount: 0))
    }

    func test_chipCount_autrePuce_neRepeteJamaisLeCompte() {
        let others = NotificationCategory.allCases.filter { $0 != .unread }
        XCTAssertTrue(others.allSatisfy { NotificationListRecipe.chipCount(for: $0, unreadCount: 12) == nil })
    }

    func test_emptyExit_categorieFiltree_ramenesATout() {
        let filtered = NotificationCategory.allCases.filter { $0 != .all }
        XCTAssertTrue(filtered.allSatisfy { NotificationListRecipe.emptyExit(for: $0) == .showAll })
    }

    func test_emptyExit_tout_actualise() {
        XCTAssertEqual(NotificationListRecipe.emptyExit(for: .all), .refresh)
    }
}
