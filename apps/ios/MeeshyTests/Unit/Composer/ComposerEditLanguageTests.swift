import XCTest
@testable import Meeshy

/// #24359 (H2) — la langue d'un message se change en le modifiant.
@MainActor
final class ComposerEditLanguageTests: XCTestCase {

    func test_opening_onTheMessageLanguage_notTheDraftOne() {
        XCTAssertEqual(ComposerEditLanguage.opening(messageLanguage: "es", current: "fr"), "es")
    }

    func test_opening_regionalCode_isNormalized() {
        XCTAssertEqual(ComposerEditLanguage.opening(messageLanguage: "pt-BR", current: "fr"), "pt")
    }

    func test_opening_unknownLanguage_keepsTheCurrentOne() {
        XCTAssertEqual(ComposerEditLanguage.opening(messageLanguage: nil, current: "en"), "en")
    }

    func test_declared_languageUnchanged_declaresNothing() {
        XCTAssertNil(ComposerEditLanguage.declared(chosen: "es", opened: "es"))
    }

    func test_declared_languageChanged_declaresTheChoice() {
        XCTAssertEqual(ComposerEditLanguage.declared(chosen: "it", opened: "es"), "it")
    }

    func test_declared_outsideAnEdit_declaresNothing() {
        XCTAssertNil(ComposerEditLanguage.declared(chosen: "it", opened: nil))
    }

    func test_submits_sameTextSameLanguage_doesNotLeave() {
        XCTAssertFalse(ComposerEditLanguage.submits(content: " Hola ", originalContent: "Hola", declaredLanguage: nil))
    }

    func test_submits_sameTextNewLanguage_leaves() {
        XCTAssertTrue(ComposerEditLanguage.submits(content: "Hola", originalContent: "Hola", declaredLanguage: "it"))
    }

    func test_submits_newText_leaves() {
        XCTAssertTrue(ComposerEditLanguage.submits(content: "Hola amigos", originalContent: "Hola", declaredLanguage: nil))
    }

    func test_submits_blankText_neverLeaves() {
        XCTAssertFalse(ComposerEditLanguage.submits(content: "  ", originalContent: "Hola", declaredLanguage: "it"))
    }

    /// La conversation chiffrée passe par un DÉCORATEUR : la langue déclarée doit le traverser, sinon elle se perd.
    func test_encryptedCommands_forwardTheDeclaredLanguage() throws {
        let decorator = AppSourceGuard.stripComments(try AppSourceGuard.unit(
            "Meeshy/Features/Main/ViewModels/Conversation/EndToEndSignalCommands.swift"))
        XCTAssertTrue(decorator.contains("originalLanguage: originalLanguage, beforeOptimisticWrite: beforeOptimisticWrite"))
    }
}

/// #24359 (H2) — l'édition ouvre la pastille sur la langue du message et rend
/// celle du brouillon en se terminant (#4003 pour le texte).
@MainActor
final class ConversationComposerStateEditLanguageTests: XCTestCase {

    private func editing(language: String = "es", draftLanguage: String = "fr") -> ConversationComposerState {
        var state = ConversationComposerState()
        state.selectedLanguage = draftLanguage
        state.beginEdit("m1", content: "Hola amigos", language: language, draft: "mon brouillon")
        return state
    }

    func test_beginEdit_opensOnTheMessageLanguage() {
        XCTAssertEqual(editing(language: "es").selectedLanguage, "es")
    }

    func test_beginEdit_onAnotherMessage_keepsTheFirstDraftAndItsLanguage() {
        var state = editing(language: "es", draftLanguage: "fr")
        state.beginEdit("m2", content: "Hello", language: "en", draft: "Hola amigos")

        XCTAssertEqual(state.selectedLanguage, "en")
        XCTAssertEqual(state.endEdit(), "mon brouillon")
        XCTAssertEqual(state.selectedLanguage, "fr")
    }

    func test_endEdit_restoresTheDraftAndItsLanguage() {
        var state = editing()

        XCTAssertEqual(state.endEdit(), "mon brouillon")
        XCTAssertEqual(state.selectedLanguage, "fr")
        XCTAssertNil(state.editingMessageId)
        XCTAssertNil(state.editingOpenedLanguage)
    }

    func test_languageOnlyChange_isDeclaredAndSubmits() {
        var state = editing(language: "es")
        state.selectedLanguage = "it"

        XCTAssertEqual(state.declaredEditLanguage, "it")
        XCTAssertTrue(state.editSubmits("Hola amigos"))
    }

    func test_nothingChanged_declaresNothingAndDoesNotSubmit() {
        let state = editing(language: "es")

        XCTAssertNil(state.declaredEditLanguage)
        XCTAssertFalse(state.editSubmits("Hola amigos"))
    }
}
