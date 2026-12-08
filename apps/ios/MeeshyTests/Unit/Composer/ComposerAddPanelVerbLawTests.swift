import XCTest
@testable import Meeshy

/// **Le verbe du panneau d'ajout** (#22700, relecture du lot) : en feuille, il
/// dit ce que devient la sélection selon la destination de la graine (écran
/// C1). Sous la barre, l'envoi n'est plus dans le panneau : il est à droite du
/// champ, quand le clavier n'est pas là (#23001).
final class ComposerAddPanelVerbLawTests: XCTestCase {

    // MARK: - Sous la barre

    /// Le Sondage porte son propre envoi : aucun autre « Envoyer » ne se pose
    /// tant qu'il est la page montrée (la règle de la rangée le lit ici).
    func test_pageSendsItself_onlyThePoll() {
        XCTAssertTrue(ComposerAddPanelVerbLaw.pageSendsItself(.poll))
        XCTAssertFalse(ComposerAddPanelVerbLaw.pageSendsItself(.location))
        XCTAssertFalse(ComposerAddPanelVerbLaw.pageSendsItself(.recents))
    }

    @MainActor
    func test_title_countsThePickedPieces() {
        XCTAssertTrue(ComposerAddPanelVerbLaw.Action.pose(count: 3).title.contains("3"))
        XCTAssertTrue(ComposerAddPanelVerbLaw.Action.attach(count: 2).title.contains("2"))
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

    // MARK: - Câblage

    /// Sous la barre, le panneau ne porte plus d'envoi : il est à droite du
    /// champ (#23001). Deux « Envoyer » à l'écran feraient la même chose à
    /// deux places.
    func test_bar_panelCarriesNoSendVerb() throws {
        let source = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/UniversalComposerBar+Attachments.swift"))
        XCTAssertTrue(source.contains("verb: nil"))
        XCTAssertFalse(source.contains("panelSendVerb"))
    }
}
