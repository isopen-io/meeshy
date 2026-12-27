import XCTest
@testable import MeeshyUI

/// Le menu « … » du détail d'une communauté (#21974) : Réglages au créateur, Quitter à un membre qui ne l'a pas
/// créée, Signaler à tout lecteur sauf le créateur.
final class CommunityDetailMenuEntryTests: XCTestCase {

    func test_entries_leCreateur_neVoitQueLesReglages() {
        XCTAssertEqual(CommunityDetailMenuEntry.entries(isCreator: true, isMember: true, mayReport: true), [.settings])
    }

    func test_entries_unMembre_quitteOuSignale() {
        XCTAssertEqual(CommunityDetailMenuEntry.entries(isCreator: false, isMember: true, mayReport: true), [.leave, .report])
    }

    func test_entries_unVisiteur_neFaitQueSignaler() {
        XCTAssertEqual(CommunityDetailMenuEntry.entries(isCreator: false, isMember: false, mayReport: true), [.report])
    }

    /// L'action de l'hôte se lit avant ce qui retire ou signale, et suffit à faire exister le menu.
    func test_entries_lActionDeLHote_precedeLesGestesDestructeurs() {
        XCTAssertEqual(CommunityDetailMenuEntry.entries(isCreator: true, isMember: true, mayReport: true, hasHostAction: true), [.settings, .host])
        XCTAssertEqual(CommunityDetailMenuEntry.entries(isCreator: false, isMember: true, mayReport: true, hasHostAction: true), [.host, .leave, .report])
        XCTAssertEqual(CommunityDetailMenuEntry.entries(isCreator: false, isMember: false, mayReport: false, hasHostAction: true), [.host])
    }

    func test_entries_sansSignalementOffert_unVisiteurNAAucunMenu() {
        XCTAssertTrue(CommunityDetailMenuEntry.entries(isCreator: false, isMember: false, mayReport: false).isEmpty)
    }
}
