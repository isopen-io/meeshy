import XCTest
import MeeshySDK
@testable import MeeshyUI

/// #24850 — « Aucune conversation en commun » ne se dit qu'après avoir lu : tant que ni le cache ni le serveur n'ont
/// répondu sur une liste vide, la place se tient par la silhouette d'une rangée, jamais par un vide qui ment.
final class ProfileSharedConversationsDisplayTests: XCTestCase {

    private func conversation(_ id: String) -> MeeshyConversation {
        MeeshyConversation(id: id, identifier: id, type: .direct)
    }

    func test_resolve_emptyWhileLoading_holdsThePlaceInsteadOfSayingNothingInCommon() {
        XCTAssertEqual(ProfileSharedConversationsDisplay.resolve(conversations: [], isLoading: true), .loading)
    }

    func test_resolve_emptyOnceRead_saysNothingInCommon() {
        XCTAssertEqual(ProfileSharedConversationsDisplay.resolve(conversations: [], isLoading: false), .empty)
    }

    func test_resolve_cachedRowsWhileLoading_showsTheRowsWithoutAnyLoadingState() {
        XCTAssertEqual(
            ProfileSharedConversationsDisplay.resolve(conversations: [conversation("c1")], isLoading: true),
            .rows
        )
    }
}
