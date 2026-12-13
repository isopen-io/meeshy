import XCTest
@testable import MeeshyUI

/// La liste des communautés passe d'un état à l'autre en fondu (#18290) : la phase est
/// l'identité que l'animation suit. Cache d'abord : une liste non vide ne montre jamais
/// le sablier, même pendant une relecture.
final class CommunityListPhaseTests: XCTestCase {

    func test_of_cacheVideEnLecture_montreLeSablier() {
        XCTAssertEqual(CommunityListPhase.of(isLoading: true, isEmpty: true), .loading)
    }

    func test_of_listeVideLue_montreLEtatVide() {
        XCTAssertEqual(CommunityListPhase.of(isLoading: false, isEmpty: true), .empty)
    }

    func test_of_listeNonVideEnRelecture_resteSurLaGrille() {
        XCTAssertEqual(CommunityListPhase.of(isLoading: true, isEmpty: false), .grid)
    }

    func test_of_listeNonVideLue_montreLaGrille() {
        XCTAssertEqual(CommunityListPhase.of(isLoading: false, isEmpty: false), .grid)
    }
}
