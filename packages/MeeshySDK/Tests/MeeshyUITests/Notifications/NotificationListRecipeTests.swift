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

    /// La recette ne vaut que si l'écran la lit : le compte n'est plus écrit
    /// sous l'en-tête, il passe par la puce, et le vide prend sa sortie ici.
    func test_ecran_litLaRecette_etNEcritPlusLeCompteSousLEnTete() throws {
        let packageRoot = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let screen = try String(contentsOf: packageRoot.appendingPathComponent(
            "Sources/MeeshyUI/Notifications/NotificationListScreen.swift"), encoding: .utf8)
        XCTAssertFalse(screen.contains("Text(NotificationListCopy.unreadLabel"),
                       "le compte des non lues ne s'écrit plus en ligne sous l'en-tête")
        let label = try XCTUnwrap(screen.components(separatedBy: "chipLabel: { chip, ink in").last)
        XCTAssertTrue(label.prefix(500).contains("NotificationListRecipe.chipCount(for: category, unreadCount: unreadCount)"),
                      "la puce « Non lues » dessine le compte que la recette lui donne")
        XCTAssertTrue(label.prefix(500).contains("MeeshyBadge(.count(count)"), "le compte est la pastille du kit")
        XCTAssertTrue(screen.contains("NotificationListRecipe.emptyExit(for: category)"),
                      "le vide prend sa sortie dans la recette")
        XCTAssertTrue(screen.contains("MeeshyStateBlock("), "le vide est le bloc d'état du kit")
        XCTAssertTrue(screen.contains("protectedTitle: viewModel.protectedTitle(for: notification)"),
                      "chaque ligne demande à l'hôte si sa conversation est protégée (#26800)")
    }
}
