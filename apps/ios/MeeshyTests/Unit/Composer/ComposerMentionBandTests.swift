import XCTest
@testable import Meeshy

/// **Loi 10 de la barre de saisie** (#22484) : le (@) se pose dans le champ,
/// et les personnes à mentionner s'affichent en chips dans la bande au-dessus
/// du champ — elles y passent avant les emojis et le détail d'une protection.
final class ComposerMentionBandTests: XCTestCase {

    private func source(_ path: String) throws -> String {
        let iosRoot = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: iosRoot.appendingPathComponent(path), encoding: .utf8)
    }

    func test_mentionsOuvertes_prennentLaBande() {
        XCTAssertEqual(ComposerFieldBandOccupant.resolve(mentionsOpen: true, textEmojis: ["🎂"]), .mentions)
        XCTAssertEqual(ComposerFieldBandOccupant.resolve(mentionsOpen: true, textEmojis: []), .mentions)
    }

    /// Un hôte qui n'offre pas les mentions n'a ni (@) ni chips (loi 8).
    func test_leArobase_nExisteQueSiLHoteOffreLesMentions() throws {
        let layout = try source("Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift")
        XCTAssertTrue(layout.contains("if mentionSource != nil { ComposerMentionDoor("))
        XCTAssertTrue(layout.contains("mentions: mentionSource"))
    }

    /// Le (@) ouvre la même liste que taper « @ » : il écrit « @ » au curseur.
    func test_leArobase_ecritAuCurseurEtDonneLeFocus() throws {
        let layout = try source("Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift")
        XCTAssertTrue(layout.contains("insertAtCaret(\"@\"); focusTextField()"))
    }

    /// La conversation passe par la bande : le panneau posé au-dessus de la
    /// barre n'y est plus monté.
    func test_laConversation_offreLesMentionsParLaBande() throws {
        let host = try source("Meeshy/Features/Main/Views/ConversationView+Composer.swift")
        let dock = try source("Meeshy/Features/Main/Views/ConversationView+ComposerDock.swift")
        XCTAssertTrue(host.contains("mentionSource: .conversation(viewModel"))
        XCTAssertFalse(dock.contains("MentionSuggestionOverlay("))
    }

    /// Chaque chip garde une cible de 44 pt et un libellé VoiceOver.
    func test_lesChips_cibleDe44ptEtLibelle() throws {
        let band = try source("Meeshy/Features/Main/Components/ComposerMentionBand.swift")
        XCTAssertTrue(band.contains(".frame(minHeight: MeeshyControlSize.tapTarget)"))
        XCTAssertTrue(band.contains("composer.mention.row"))
        XCTAssertTrue(band.contains("composer.mention.door"))
    }
}
