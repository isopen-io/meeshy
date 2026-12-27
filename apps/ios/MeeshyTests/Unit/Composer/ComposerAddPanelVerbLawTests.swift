import MeeshyUI
import SwiftUI
import XCTest
@testable import Meeshy

/// **Le verbe du panneau d'ajout** (#22700, relecture du lot) : sans bouton
/// d'envoi dans la barre, le panneau qui a pris la place du clavier porte
/// l'envoi — un geste, comme la touche Retour. En feuille, il dit ce que
/// devient la sélection selon la destination de la graine (écran C1).
final class ComposerAddPanelVerbLawTests: XCTestCase {

    // MARK: - Sous la barre

    func test_embedded_attachmentsOnly_sendsThemInOneGesture() {
        XCTAssertEqual(ComposerAddPanelVerbLaw.embedded(pending: 2, hasText: false, isEditing: false), .send(count: 2))
    }

    func test_embedded_textOnly_sendsTheText() {
        XCTAssertEqual(ComposerAddPanelVerbLaw.embedded(pending: 0, hasText: true, isEditing: false), .send(count: 0))
    }

    func test_embedded_nothingToSend_noVerb() {
        XCTAssertNil(ComposerAddPanelVerbLaw.embedded(pending: 0, hasText: false, isEditing: false))
    }

    func test_embedded_editing_savesOnlyWithText() {
        XCTAssertEqual(ComposerAddPanelVerbLaw.embedded(pending: 0, hasText: true, isEditing: true), .save)
        XCTAssertNil(ComposerAddPanelVerbLaw.embedded(pending: 3, hasText: false, isEditing: true))
    }

    /// Le Sondage porte son propre envoi : deux « Envoyer » à l'écran, et
    /// celui du panneau envoyait le texte de la barre puis refermait le
    /// panneau, emportant le brouillon du sondage.
    func test_embedded_pollIsTheCurrentPage_noPanelVerb() {
        XCTAssertNil(ComposerAddPanelVerbLaw.embedded(pending: 0, hasText: true, isEditing: false, currentPage: .poll))
        XCTAssertNil(ComposerAddPanelVerbLaw.embedded(pending: 2, hasText: true, isEditing: true, currentPage: .poll))
    }

    /// Des éléments cochés dans le Kernel portent leur « Envoyer (n) » : ce que dit une page ne vaut que pour elle, et s'oublie avec elle.
    @MainActor
    func test_sendsItself_isReadOnThePageShown() {
        var selection = ComposerDrawerSelection(tab: .kernel)
        selection.page(.kernel, sendsItself: true)
        XCTAssertTrue(selection.sendsItself(.kernel))
        XCTAssertFalse(selection.sendsItself(.recents))
        XCTAssertFalse(selection.sendsItself(nil))
        selection.page(.kernel, sendsItself: false)
        XCTAssertFalse(selection.sendsItself(.kernel))
    }

    /// Celui du panneau, au même mot, enverrait le message : il s'efface, sans faire monter la grille sous le doigt.
    @MainActor
    func test_panelVerb_hiddenWhileThePageSends_keepsItsPlace() throws {
        func page(verbShown: Bool) throws -> (CGRect, [String]) {
            let screen = RenderedScreen(
                MeeshyAddPanel(label: "Panneau", tabsLabel: "Onglets", tabs: [MeeshyAddPanelTab(id: 0, title: "Kernel", systemImage: "lock")],
                               verb: MeeshyAddPanelVerb(title: "Envoyer (1)", isShown: verbShown, identifier: "composer.send") {}) { _ in
                    Text("Grille").frame(maxWidth: .infinity, maxHeight: .infinity)
                }, size: CGSize(width: 402, height: 600))
            defer { screen.dismount() }
            return (try XCTUnwrap(screen.frame(labeled: "Grille")), screen.labels)
        }
        let shown = try page(verbShown: true)
        let hidden = try page(verbShown: false)
        XCTAssertTrue(shown.1.contains("Envoyer (1)"))
        XCTAssertFalse(hidden.1.contains("Envoyer (1)"), "effacé pour l'œil comme pour VoiceOver")
        XCTAssertEqual(hidden.0, shown.0)
    }

    func test_embedded_otherCurrentPage_keepsTheVerb() {
        XCTAssertEqual(ComposerAddPanelVerbLaw.embedded(pending: 0, hasText: true, isEditing: false, currentPage: .location),
                       .send(count: 0))
        XCTAssertEqual(ComposerAddPanelVerbLaw.embedded(pending: 1, hasText: false, isEditing: false, currentPage: .recents),
                       .send(count: 1))
    }

    /// La barre montre son ↑ dès que le clavier est caché (retour porteur 26, planche `Panneau.png`) : un
    /// « Envoyer » de plus dans le panneau faisait deux boutons pour la même action.
    func test_embedded_barShowsItsOwnSend_noPanelVerb() {
        XCTAssertNil(ComposerAddPanelVerbLaw.embedded(pending: 2, hasText: true, isEditing: false, barSends: true))
        XCTAssertNil(ComposerAddPanelVerbLaw.embedded(pending: 0, hasText: true, isEditing: true, barSends: true),
                     "En édition, l'enregistrement de la barre suffit")
    }

    func test_embedded_barWithoutSend_panelCarriesIt() {
        XCTAssertEqual(ComposerAddPanelVerbLaw.embedded(pending: 1, hasText: false, isEditing: false, barSends: false),
                       .send(count: 1))
    }

    @MainActor
    func test_title_sendWithPieces_countsThem_sendTextOnly_saysSend() {
        XCTAssertTrue(ComposerAddPanelVerbLaw.Action.send(count: 2).title.contains("2"))
        XCTAssertFalse(ComposerAddPanelVerbLaw.Action.send(count: 0).title.contains("0"))
        XCTAssertTrue(ComposerAddPanelVerbLaw.Action.pose(count: 3).title.contains("3"))
    }

    // MARK: - En feuille (écran C1)

    func test_sheet_sceneWithTwoPicked_poses() {
        XCTAssertEqual(ComposerAddPanelVerbLaw.sheet(destination: .scene, picked: 2), .pose(count: 2))
        XCTAssertEqual(ComposerAddPanelVerbLaw.sheet(destination: .publication, picked: 1), .pose(count: 1))
    }

    func test_sheet_conversationOrComment_adds() {
        XCTAssertEqual(ComposerAddPanelVerbLaw.sheet(destination: .comment, picked: 4), .attach(count: 4))
        XCTAssertEqual(ComposerAddPanelVerbLaw.sheet(destination: .conversation, picked: 1), .attach(count: 1))
    }

    func test_sheet_nothingPicked_noVerb() {
        XCTAssertNil(ComposerAddPanelVerbLaw.sheet(destination: .scene, picked: 0))
    }

    /// G5 (#22960) — « Kernel » à côté du verbe, sur des médias choisis seulement.
    func test_sheetCompanion_keepsTheSelectionInKernel_onlyWithMediaAndAKernel() {
        XCTAssertEqual(ComposerAddPanelVerbLaw.sheetCompanion(picked: 3, offersKernel: true), .kernel)
        XCTAssertNil(ComposerAddPanelVerbLaw.sheetCompanion(picked: 0, offersKernel: true))
        XCTAssertNil(ComposerAddPanelVerbLaw.sheetCompanion(picked: 3, offersKernel: false), "sans Kernel, l'action est absente")
    }

    // MARK: - Câblage

    /// La feuille remet « Kernel » à la grille qu'elle montre, et le panneau le rend à côté du verbe.
    func test_sheet_handsKernelToItsOwnGrid() throws {
        let sheet = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/ComposerAddPanelView.swift"))
        XCTAssertTrue(sheet.contains("companion: verbCompanion)"))
        XCTAssertTrue(sheet.contains("recentMedia.grid.ask(option)"))
        XCTAssertTrue(sheet.contains("session: recentMedia.grid,"), "la grille montrée écoute la même session")
    }

    /// Le panneau de la barre reçoit le verbe d'envoi, et l'envoi le referme.
    func test_bar_passesTheSendVerbToItsPanel() throws {
        let source = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/UniversalComposerBar+Attachments.swift"))
        XCTAssertTrue(source.contains("verb: panelSendVerb"))
        XCTAssertTrue(source.contains("ComposerAddPanelVerbLaw.embedded("))
    }
}
