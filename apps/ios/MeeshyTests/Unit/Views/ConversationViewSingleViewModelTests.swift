import XCTest
import MeeshySDK
@testable import Meeshy

/// #24171 — SwiftUI reconstruit la VALEUR `ConversationView` à chaque réévaluation de son parent (toute
/// écriture du routeur en provoque une). Construire cette valeur doit rester gratuit : le ViewModel et le
/// contrôleur de mode de lecture ne naissent que lorsque `@StateObject` les installe, une fois par écran.
@MainActor
final class ConversationViewSingleViewModelTests: XCTestCase {

    private func makeConversation() -> MeeshyConversation {
        MeeshyConversation(id: "64b000000000000000000001", identifier: "c1", type: .direct, title: "Conv", unreadCount: 3)
    }

    func test_init_repeatedByParentReevaluations_buildsNoViewModel() {
        let conversation = makeConversation()
        let before = ConversationScreenOwners.viewModelsMadeForTesting

        for _ in 0..<3 { _ = ConversationView(conversation: conversation) }

        XCTAssertEqual(ConversationScreenOwners.viewModelsMadeForTesting, before)
    }

    func test_init_repeatedByParentReevaluations_buildsNoReadingModeController() {
        let conversation = makeConversation()
        let before = ConversationScreenOwners.readingModeOwnersMadeForTesting

        for _ in 0..<3 { _ = ConversationView(conversation: conversation) }

        XCTAssertEqual(ConversationScreenOwners.readingModeOwnersMadeForTesting, before)
    }
}
