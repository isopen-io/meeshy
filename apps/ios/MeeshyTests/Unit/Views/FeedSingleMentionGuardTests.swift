import XCTest
@testable import Meeshy

/// **Le fil et le détail d'un post n'affichent rien deux fois** (#21859, passe
/// d'interface #21517, règle 3). Chaque témoin nomme la valeur ou l'action qui
/// avait deux places sur un même écran, et vérifie qu'il ne lui en reste qu'une.
@MainActor
final class FeedSingleMentionGuardTests: XCTestCase {

    private func source(_ path: String) throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit(path))
    }

    private static let card = "Meeshy/Features/Main/Views/FeedPostCard.swift"
    private static let detail = "Meeshy/Features/Main/Views/PostDetailView.swift"
    private static let panel = "Meeshy/Features/Main/Views/PostDetailSecondaryTranslationPanel.swift"

    // MARK: - feed-05 : le panneau secondaire ne redit pas le drapeau de la puce

    func test_secondaryTranslationPanel_namesTheLanguage_withoutRepeatingTheChipFlag() throws {
        let panel = try source(Self.panel)
        XCTAssertFalse(panel.contains("display.flag"), "la puce active de l'en-tête montre déjà le drapeau")
        XCTAssertTrue(panel.contains("Text(display.name)"), "le nom de la langue reste")
        XCTAssertTrue(panel.contains("\"a11y.post.secondary_translation\""), "le nom accessible dit la langue")
    }

    func test_feedCard_mountsTheSharedSecondaryPanel_notATwin() throws {
        let card = try source(Self.card)
        XCTAssertTrue(card.contains("PostDetailSecondaryTranslationPanel("), "un seul panneau pour le fil et le détail")
        XCTAssertFalse(card.contains("\"a11y.feed.post.translation\""), "l'ancien nom accessible ne disait pas la langue")
    }
}
