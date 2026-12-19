import XCTest
@testable import MeeshyUI

/// L'onglet Conversations du détail d'une communauté (#21900) dit ce qui se passe :
/// une lecture en cours n'est pas une communauté vide, et une première page qui a
/// échoué n'est pas « Aucune conversation pour l'instant ».
final class CommunityConversationsPhaseTests: XCTestCase {

    func test_of_listeVide_enLecture_estLeChargement() {
        XCTAssertEqual(CommunityConversationsPhase.of(conversationCount: 0, isLoading: true, firstPageFailed: false), .loading)
    }

    func test_of_listeVide_lue_estLeVide() {
        XCTAssertEqual(CommunityConversationsPhase.of(conversationCount: 0, isLoading: false, firstPageFailed: false), .empty)
    }

    func test_of_listeVide_premierePageEchouee_estLEchec_jamaisLeVide() {
        XCTAssertEqual(CommunityConversationsPhase.of(conversationCount: 0, isLoading: false, firstPageFailed: true), .failed)
    }

    func test_of_relectureApresEchec_estLeChargement() {
        XCTAssertEqual(CommunityConversationsPhase.of(conversationCount: 0, isLoading: true, firstPageFailed: true), .loading)
    }

    func test_of_listeDejaLue_resteAffichee_pendantUneRelecture() {
        XCTAssertEqual(CommunityConversationsPhase.of(conversationCount: 3, isLoading: true, firstPageFailed: false), .listed)
    }
}
