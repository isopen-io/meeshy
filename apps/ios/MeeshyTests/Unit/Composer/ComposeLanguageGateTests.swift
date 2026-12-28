import XCTest
@testable import Meeshy

/// #26317 — un contenu part dans la langue de l'interface ; une autre langue reconnue se demande, elle ne s'applique
/// jamais en silence.
final class ComposeLanguageGateTests: XCTestCase {
    private let english = "How are you doing today my friend?"

    private func holds(_ gate: inout ComposeLanguageGate, text: String? = nil, declared: String = "fr",
                       byHand: Bool = false, confidence: Double = 0.98) -> Bool {
        gate.holds(text: text ?? english, declared: declared, isDeclaredByHand: byHand, wording: .message,
                   detect: { _ in (language: "en", confidence: confidence) })
    }

    // MARK: - La langue d'un contenu

    func test_default_isTheInterfaceLanguage() {
        XCTAssertEqual(DefaultComposerLanguage.resolve(published: "es", bundled: "en"), "es")
    }

    func test_default_withoutAPublishedLanguage_readsTheBundle() {
        XCTAssertEqual(DefaultComposerLanguage.resolve(published: nil, bundled: "pt-BR"), "pt")
    }

    func test_default_withNothingToRead_isFrench() {
        XCTAssertEqual(DefaultComposerLanguage.resolve(published: nil, bundled: nil), "fr")
    }

    /// L'édition DÉCLARE la langue de la pastille au serveur (#6600) : elle s'ouvre sur celle du commentaire.
    func test_editing_opensOnTheStoredLanguage() {
        XCTAssertEqual(DefaultComposerLanguage.resolve(editing: "pt-BR", current: "fr"), "pt")
        XCTAssertEqual(DefaultComposerLanguage.resolve(editing: nil, current: "en"), "en")
        XCTAssertEqual(DefaultComposerLanguage.resolve(editing: "", current: "en"), "en")
    }

    // MARK: - La question

    func test_holds_anotherLanguage_asks() {
        var gate = ComposeLanguageGate()
        XCTAssertTrue(holds(&gate))
        XCTAssertEqual(gate.question, ComposeLanguagePrompt(detected: "en", declared: "fr", wording: .message))
    }

    func test_holds_theDeclaredLanguage_sendsWithoutAsking() {
        var gate = ComposeLanguageGate()
        XCTAssertFalse(holds(&gate, declared: "en"))
        XCTAssertNil(gate.question)
    }

    func test_holds_aLanguageChosenByHand_isNeverQuestioned() {
        var gate = ComposeLanguageGate()
        XCTAssertFalse(holds(&gate, byHand: true))
    }

    func test_holds_aShortOrUncertainText_isNeverQuestioned() {
        var gate = ComposeLanguageGate()
        XCTAssertFalse(holds(&gate, text: "ok lol"))
        XCTAssertFalse(holds(&gate, confidence: 0.7))
    }

    func test_answer_isAskedOncePerDraft() {
        var gate = ComposeLanguageGate()
        XCTAssertTrue(holds(&gate))
        gate.answer(declared: "fr")
        XCTAssertNil(gate.question)
        XCTAssertFalse(holds(&gate))
    }

    func test_dismiss_asksAgainAtTheNextSend() {
        var gate = ComposeLanguageGate()
        XCTAssertTrue(holds(&gate))
        gate.question = nil
        XCTAssertTrue(holds(&gate))
    }

    /// La réponse valait pour CE texte : le suivant repart de la langue déclarée, et la question peut revenir.
    func test_finish_givesBackTheDeclaredLanguage() {
        var gate = ComposeLanguageGate()
        XCTAssertNil(gate.finish())
        _ = holds(&gate)
        gate.answer(declared: "fr")
        XCTAssertEqual(gate.finish(), "fr")
        XCTAssertTrue(holds(&gate))
    }

    // MARK: - Les mots

    func test_words_elideTheFrenchArticle() {
        XCTAssertTrue(ComposeLanguageWords.elides("anglais"))
        XCTAssertTrue(ComposeLanguageWords.elides("hébreu"))
        XCTAssertFalse(ComposeLanguageWords.elides("français"))
        XCTAssertFalse(ComposeLanguageWords.elides("hindi"))
    }

    func test_words_nameBothLanguages() {
        let words = ComposeLanguageWords(prompt: ComposeLanguagePrompt(detected: "en", declared: "fr", wording: .publication),
                                         locale: Locale(identifier: "en"))
        XCTAssertTrue(words.title.contains("English"))
        XCTAssertTrue(words.send.contains("English"))
        XCTAssertTrue(words.keep.contains("French"))
        XCTAssertFalse(words.title.contains("%@"))
    }
}
