import XCTest
@testable import MeeshyUI

/// Le détail d'une communauté et la feuille d'ajout de conversation passent d'un état à
/// l'autre en fondu (#18290 M1) : la phase est l'identité que l'animation suit. Cache
/// d'abord : une communauté déjà lue reste affichée pendant une relecture, et une relecture
/// après un échec montre le sablier plutôt que l'échec d'avant.
final class CommunityDetailPhaseTests: XCTestCase {

    func test_of_rienDeLuEnLecture_montreLeSablier() {
        XCTAssertEqual(CommunityDetailPhase.of(isLoading: true, hasCommunity: false, hasFailure: false), .loading)
    }

    func test_of_rienDeLuAvantLaPremiereLecture_montreLeSablierPlutotQuUnEcranVide() {
        XCTAssertEqual(CommunityDetailPhase.of(isLoading: false, hasCommunity: false, hasFailure: false), .loading)
    }

    func test_of_communauteLueEnRelecture_resteSurLeContenu() {
        XCTAssertEqual(CommunityDetailPhase.of(isLoading: true, hasCommunity: true, hasFailure: false), .loaded)
    }

    func test_of_communauteLueMalgreUnEchecDeRelecture_resteSurLeContenu() {
        XCTAssertEqual(CommunityDetailPhase.of(isLoading: false, hasCommunity: true, hasFailure: true), .loaded)
    }

    func test_of_echecSansCommunaute_montreLEchec() {
        XCTAssertEqual(CommunityDetailPhase.of(isLoading: false, hasCommunity: false, hasFailure: true), .failed)
    }

    func test_of_nouvelEssaiApresUnEchec_montreLeSablier() {
        XCTAssertEqual(CommunityDetailPhase.of(isLoading: true, hasCommunity: false, hasFailure: true), .loading)
    }

    func test_addChannel_rienDeLuEnLecture_montreLeSablier() {
        XCTAssertEqual(CommunityAddChannelPhase.of(isLoading: true, hasConversations: false, hasShown: false), .loading)
    }

    func test_addChannel_rienAMontrerUneFoisLu_montreLEtatVide() {
        XCTAssertEqual(CommunityAddChannelPhase.of(isLoading: false, hasConversations: true, hasShown: false), .empty)
    }

    func test_addChannel_listeLueEnRelecture_resteSurLaListe() {
        XCTAssertEqual(CommunityAddChannelPhase.of(isLoading: true, hasConversations: true, hasShown: true), .list)
    }

    func test_addChannel_listeLue_montreLaListe() {
        XCTAssertEqual(CommunityAddChannelPhase.of(isLoading: false, hasConversations: true, hasShown: true), .list)
    }
}
