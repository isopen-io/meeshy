import XCTest
@testable import MeeshyUI

/// L'écran « Inviter des membres » ne s'enveloppe dans sa propre pile que présenté en
/// feuille (#18290 N5). Poussé dans la pile du Router ou posé à la racine du panneau iPad,
/// il emprunte la barre de son hôte : une pile imbriquée dans une destination de pile
/// empilait deux barres et deux sorties.
final class CommunityInviteChromeTests: XCTestCase {

    func test_resolve_sansFermetureDeLHote_porteSaProprePile() {
        let chrome = CommunityInviteChrome.resolve(hostCloses: false)
        XCTAssertEqual(chrome, .ownStack)
        XCTAssertTrue(chrome.wrapsInNavigationStack)
    }

    func test_resolve_hoteQuiFerme_empruntePileDeLHote() {
        let chrome = CommunityInviteChrome.resolve(hostCloses: true)
        XCTAssertEqual(chrome, .hostStack)
        XCTAssertFalse(chrome.wrapsInNavigationStack)
    }
}
