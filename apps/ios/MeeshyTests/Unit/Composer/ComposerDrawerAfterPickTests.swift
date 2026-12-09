import XCTest
import MeeshyUI
@testable import Meeshy

/// **Le panneau du (+) reste ouvert pendant qu'on choisit** (#22110, tranche de
/// #21962). Depuis que les tuiles sont devenues des onglets (#22444, loi 2),
/// chaque onglet-porte branche sa porte telle quelle, sans refermer le panneau.
final class ComposerDrawerAfterPickTests: XCTestCase {

    private func attachmentsCode() throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Components/UniversalComposerBar+Attachments.swift")
        return AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
    }

    private func occurrences(of needle: String, in code: String) -> Int {
        code.components(separatedBy: needle).count - 1
    }

    func test_everyDoorTab_opensItsDoorWithoutClosingThePanel() throws {
        let code = try attachmentsCode()
        XCTAssertTrue(code.contains("carouselDoor(for: tab)"), "L'onglet ouvre sa porte, le panneau reste là.")
        XCTAssertFalse(code.contains("ComposerDrawerAfterPick"), "Plus aucune tuile ne referme le tiroir.")
    }

    // MARK: - Ce qu'un onglet montre (#22694)

    /// Un hôte qui sert l'onglet en ligne le montre dans le panneau, avant toute porte.
    func test_route_tabServedInline_showsTheInlinePage() {
        for tab in [ComposerDrawerTab.gallery, .files, .poll, .location, .contact, .meeshy] {
            XCTAssertEqual(ComposerDrawerPageRoute.route(tab, servedInline: true), .inline, "\(tab)")
        }
    }

    /// Un hôte sans vues en ligne (commentaires, story, réponse à un média) garde chaque porte.
    func test_route_hostWithoutInlinePages_keepsEveryDoor() {
        for tab in [ComposerDrawerTab.gallery, .files, .poll, .location, .contact, .meeshy] {
            XCTAssertEqual(ComposerDrawerPageRoute.route(tab, servedInline: false), .door, "\(tab)")
        }
    }

    /// Récents en sections (#22446) : la Galerie porte la grille des médias,
    /// son propre contenu, avant toute vue en ligne ou porte.
    func test_route_galleryWhileItHoldsTheGrid_carriesItsOwnContent() {
        XCTAssertEqual(ComposerDrawerPageRoute.route(.gallery, servedInline: true, galleryIsGrid: true), .content)
        XCTAssertEqual(ComposerDrawerPageRoute.route(.gallery, servedInline: false, galleryIsGrid: true), .content)
        XCTAssertEqual(ComposerDrawerPageRoute.route(.files, servedInline: false, galleryIsGrid: true), .door)
    }

    func test_route_recentsStickersEmoji_carryTheirOwnContent() {
        for tab in [ComposerDrawerTab.recents, .stickers, .emoji] {
            XCTAssertEqual(ComposerDrawerPageRoute.route(tab, servedInline: true), .content, "\(tab)")
            XCTAssertEqual(ComposerDrawerPageRoute.route(tab, servedInline: false), .content, "\(tab)")
        }
    }

    /// Écran P5 (#22112, #22785) : le panneau cède au clavier qu'ouvre un champ
    /// de ses pages (`composerPanelFieldFocus`), donc le sondage se compose et
    /// le lieu se cherche EN LIGNE — plus aucune feuille pour ces deux onglets.
    func test_conversation_servesContactMeeshyPollAndLocationInline() {
        XCTAssertEqual(ComposerDrawerInlinePages.conversationTabs, [.contact, .meeshy, .poll, .location])
    }

    /// Une vue en ligne se ferme vers le panneau, jamais vers l'écran qui le porte.
    @MainActor
    func test_inlineClose_withAPanelHost_closesThePanel_notTheScreen() {
        var panelClosed = false
        var screenDismissed = false
        MeeshySheetClose.perform(host: { panelClosed = true }, system: { screenDismissed = true })
        XCTAssertTrue(panelClosed)
        XCTAssertFalse(screenDismissed)
    }

    @MainActor
    func test_inlineClose_withoutAHost_dismissesTheSheet() {
        var screenDismissed = false
        MeeshySheetClose.perform(host: nil, system: { screenDismissed = true })
        XCTAssertTrue(screenDismissed)
    }

    /// **Une bande des récents, pas deux** (revue de #22444). La Galerie montait
    /// une seconde `RecentMediaStrip` sur le MÊME modèle : la page qui sortait
    /// suspendait la photothèque (`model.suspend()` à sa disparition) pendant
    /// que l'autre la montrait, et chaque bande tenait SA sélection — trois
    /// photos choisies dans Récents, puis la Galerie, et tout repartait de zéro
    /// (loi 4 : la sélection se cumule entre onglets). La bande n'est montée que
    /// par Récents ; la Galerie ouvre la photothèque par le point unique, la
    /// sélection des récents comprise, comme la tuile « + ». La
    /// Galerie a UN relais : la sélection ne se compose
    /// qu’à un endroit, et la photothèque garde ses deux appelants dans la
    /// barre (`ComposerPanelHandleLawTests`).
    func test_theRecentStrip_isMountedByRecentsOnly_andTheGalleryCarriesItsSelection() throws {
        let code = try attachmentsCode()
        XCTAssertEqual(occurrences(of: "RecentMediaStrip(", in: code), 1, "une seule bande construite")
        XCTAssertEqual(occurrences(of: "recentMediaPage", in: code), 2, "déclarée une fois, montée par Récents seul")
        XCTAssertEqual(occurrences(of: "openFullPhotoLibrary(preselecting: recentStripSelectionIds)", in: code), 1,
                       "un seul relais reprend la sélection des récents")
        XCTAssertEqual(occurrences(of: "{ openFullPhotoLibraryKeepingRecentSelection() }", in: code), 1,
                       "la Galerie passe par ce relais ; la poignée ne fait plus que porter le panneau (#22694)")
    }
}

/// **Le (+) porte le nombre de pièces jointes** (#22110). Le compte réunit les
/// pièces de la barre et celles que l'hôte tient (la conversation garde les
/// siennes) ; VoiceOver le lit, libellé tiré du catalogue.
@MainActor
final class ComposerPlusBadgeTests: XCTestCase {

    private func pieces(_ n: Int) -> [ComposerAttachment] {
        (0..<n).map { ComposerAttachment(id: "p\($0)", type: .image, name: "photo-\($0)") }
    }

    func test_count_noPiece_isZero() {
        XCTAssertEqual(ComposerPlusBadge.count(allAttachments: []), 0)
    }

    func test_count_barPieces_areCounted() {
        XCTAssertEqual(ComposerPlusBadge.count(allAttachments: pieces(3)), 3)
    }

    func test_count_hostPieces_addToBarPieces() {
        XCTAssertEqual(ComposerPlusBadge.count(allAttachments: pieces(1), hostPieces: 2), 3)
    }

    func test_count_negativeHostPieces_neverLowerTheCount() {
        XCTAssertEqual(ComposerPlusBadge.count(allAttachments: pieces(2), hostPieces: -5), 2)
    }

    /// Ouvert, le (+) devient le clavier (écrans 10 et 11 de la barre) : son nom dit qu'il rend le clavier.
    func test_buttonLabel_openPanel_saysItReturnsToTheKeyboard_andKeepsTheCount() {
        let back = String(localized: "composer.a11y.backToKeyboard", bundle: .main)
        XCTAssertNotEqual(back, "composer.a11y.backToKeyboard", "la clé existe au catalogue")
        XCTAssertEqual(ComposerPlusBadge.buttonLabel(drawerOpen: true, count: 0), back)
        XCTAssertTrue(ComposerPlusBadge.buttonLabel(drawerOpen: true, count: 2).hasPrefix(back + ", "))
    }

    /// Le glyphe dit ce que fait le toucher : fermé il ouvre (+), ouvert il rend le clavier (planche, jamais ×).
    func test_symbol_openPanel_isTheKeyboard() {
        XCTAssertEqual(ComposerPlusButton.symbol(isOpen: true), "keyboard")
    }

    func test_symbol_closedPanel_isThePlus() {
        XCTAssertEqual(ComposerPlusButton.symbol(isOpen: false), "plus")
    }

    func test_accessibilityLabel_noPiece_isTheActionAlone() {
        XCTAssertEqual(ComposerPlusBadge.accessibilityLabel(action: "Action", count: 0), "Action")
    }

    func test_accessibilityLabel_pieces_appendsTheCatalogueCount() {
        let catalogue = String.localizedStringWithFormat(
            String(localized: "composer.a11y.plusBadgeCount", bundle: .main), 3
        )
        XCTAssertNotEqual(catalogue, "composer.a11y.plusBadgeCount", "la clé existe au catalogue")
        XCTAssertEqual(ComposerPlusBadge.accessibilityLabel(action: "Action", count: 3), "Action, \(catalogue)")
    }
}

/// La rangée d'outils (éphémère, vue unique, effets, langue, caméra) s'efface quand le panneau
/// d'ajout est ouvert, comme pendant une prise (écrans 10 et 11 de la barre).
final class ComposerToolbarRowLawTests: XCTestCase {
    func test_shows_atRest_isTrue() {
        XCTAssertTrue(ComposerToolbarRowLaw.shows(recording: false, panelOpen: false))
    }

    func test_shows_panelOpen_isFalse() {
        XCTAssertFalse(ComposerToolbarRowLaw.shows(recording: false, panelOpen: true))
    }

    func test_shows_recording_isFalse() {
        XCTAssertFalse(ComposerToolbarRowLaw.shows(recording: true, panelOpen: false))
    }
}
