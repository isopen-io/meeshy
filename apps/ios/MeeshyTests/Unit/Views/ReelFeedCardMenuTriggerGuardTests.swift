import XCTest
@testable import Meeshy

final class ReelFeedCardMenuTriggerGuardTests: XCTestCase {
    private func sourceWithoutComments(_ path: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent(path)
        let raw = try String(contentsOf: url, encoding: .utf8)
        return raw
            .replacingOccurrences(of: #"//[^\n]*"#, with: "", options: .regularExpression)
            .replacingOccurrences(of: #"/\*[\s\S]*?\*/"#, with: "", options: .regularExpression)
    }

    func test_reelFeedCard_hasOnlyOneMoreOptionsTrigger() throws {
        let source = try sourceWithoutComments("Meeshy/Features/Main/Views/ReelFeedCard.swift")
        XCTAssertFalse(source.contains("private var moreOptionsMenu:"),
            "Le trigger « … » bas-droite (property moreOptionsMenu) doit être entièrement supprimé — reelGlyph (haut-droite) devient le seul point d'entrée du menu")
        XCTAssertTrue(source.contains("private var reelGlyph"),
            "reelGlyph doit rester le seul trigger « … » de la carte")
        XCTAssertTrue(source.contains("moreOptionsMenuContent"),
            "Le contenu partagé du menu (moreOptionsMenuContent) doit rester, référencé uniquement par reelGlyph")
    }

    /// #25461 — le ⋯ de la carte est le disque du kit, au ton `.onMedia` du bouton
    /// de son voisin et du lecteur : un ton `.adaptive` suivrait le thème de l'app
    /// (aucun schéma de luminance n'est posé sur le seul libellé du menu), et le
    /// glyphe redeviendrait illisible sur un réel sombre en thème clair (#6693).
    func test_reelFeedCard_moreDisc_isTheKitDisc_readableOnAnyReel() throws {
        let source = try sourceWithoutComments("Meeshy/Features/Main/Views/ReelFeedCard.swift")
        XCTAssertTrue(source.contains("FullscreenMoreMenu {"), "le ⋯ de la carte est le ⋯ du kit, au ton par défaut")
        XCTAssertFalse(source.contains("FullscreenMoreMenu(tone: .adaptive)"),
                       "`.adaptive` sans schéma de luminance posé suit le thème de l'app")
        XCTAssertFalse(source.contains(".ultraThinMaterial"), "aucun disque de verre redessiné à la main")
    }
}
