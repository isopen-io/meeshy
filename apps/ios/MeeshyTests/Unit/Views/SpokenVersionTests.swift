import XCTest
import MeeshySDK
@testable import Meeshy

/// La langue dans laquelle un contenu se LIT à voix haute (#26430, loi 8) : celle de ce qui est affiché, sur le texte du
/// contenu et sur lui seul.
@MainActor
final class SpokenVersionTests: XCTestCase {

    private let french = Locale(identifier: "fr_FR")

    /// Les morceaux du texte et la langue que chacun porte.
    private func runs(_ text: AttributedString) -> [String: String?] {
        Dictionary(text.runs.map { (String(text[$0.range].characters), $0.languageIdentifier) }, uniquingKeysWith: { first, _ in first })
    }

    func test_theOriginalIsReadInItsLanguage_theTranslationInTheOneServed() {
        XCTAssertEqual(SpokenVersion(language: "es", originalLanguage: "es").text("Hola").languageIdentifier, "es")
        XCTAssertEqual(SpokenVersion(language: "fr", originalLanguage: "es").text("Salut").languageIdentifier, "fr")
        XCTAssertEqual(SpokenVersion(language: nil, originalLanguage: "ja").text("映画").languageIdentifier, "ja")
    }

    func test_anUnknownLanguage_saysNothing() {
        for code in [nil, "", "  ", "und"] {
            XCTAssertNil(SpokenVersion(language: code, originalLanguage: code).text("Hola").languageIdentifier)
            XCTAssertNil(SpokenVersion(language: code, originalLanguage: code).provenance(locale: french))
        }
    }

    func test_onlyTheQuotedContentTakesItsLanguage() {
        let phrase = SpokenVersion(language: "ar", originalLanguage: "ar").phrase("il y a 2 min : مرحبا", quoting: "مرحبا")

        XCTAssertEqual(runs(phrase), ["il y a 2 min : ": nil, "مرحبا": "ar"])
        XCTAssertEqual(String(phrase.characters), "il y a 2 min : مرحبا")
    }

    func test_aContentThatRepeatsAWordOfThePhrase_isTheLastOccurrence() {
        let phrase = SpokenVersion(language: "es", originalLanguage: "es").phrase("no : no", quoting: "no")
        XCTAssertEqual(phrase.runs.last?.languageIdentifier, "es")
        XCTAssertNil(phrase.runs.first?.languageIdentifier)
    }

    func test_provenance_namesTheLanguageOnlyWhenItIsNotTheInterfaceOne() {
        XCTAssertEqual(SpokenVersion(language: "es", originalLanguage: "es").provenance(locale: french), "en espagnol")
        XCTAssertNil(SpokenVersion(language: "fr", originalLanguage: "fr").provenance(locale: french))
        XCTAssertNil(SpokenVersion(language: "fr-CA", originalLanguage: "fr").provenance(locale: french))
    }

    func test_provenance_ofATranslation_saysWhereItComesFrom() throws {
        let phrase = try XCTUnwrap(SpokenVersion(language: "fr", originalLanguage: "es").provenance(locale: french))
        XCTAssertTrue(phrase.hasSuffix("de l'espagnol"), phrase)
        XCTAssertEqual(phrase.prefix(1), phrase.prefix(1).lowercased(), "la mention suit le nom de l'auteur, sans majuscule")
        XCTAssertNotNil(SpokenVersion(language: "es", originalLanguage: "fr").provenance(locale: french))
    }

    func test_introduced_putsTheMentionInTheInterfaceLanguage_andTheTextInItsOwn() {
        let spoken = SpokenVersion(language: "es", originalLanguage: "es").introduced("¿Quedamos a las 7?", locale: french)
        XCTAssertEqual(runs(spoken), ["en espagnol : ": nil, "¿Quedamos a las 7?": "es"])

        let own = SpokenVersion(language: "fr", originalLanguage: "fr").introduced("On se voit à 19 h ?", locale: french)
        XCTAssertEqual(String(own.characters), "On se voit à 19 h ?")
    }

    /// Un texte seul dit sa langue par l'environnement : dans la langue de l'interface, rien ne bouge.
    func test_theReadingLocale_changesOnlyForAnotherLanguage() {
        XCTAssertEqual(SpokenVersion.locale(for: "ja", in: french).identifier, "ja")
        XCTAssertEqual(SpokenVersion.locale(for: "fr", in: french), french)
        XCTAssertEqual(SpokenVersion.locale(for: nil, in: french), french)
    }

    // MARK: - Le texte d'une bulle

    private func message(_ content: String, language: String, attachments: [MessageAttachment] = []) -> Message {
        Message(id: "m1", conversationId: "c1", senderId: "p-1", content: content, originalLanguage: language, attachments: attachments)
    }

    private func translation(to language: String, _ text: String) -> MessageTranslation {
        MessageTranslation(id: "t-\(language)", messageId: "m1", sourceLanguage: "es", targetLanguage: language,
                           translatedContent: text, translationModel: "nllb", confidenceScore: nil)
    }

    private func bubble(
        _ message: Message, translations: [MessageTranslation] = [], chosen: String? = nil, audioLanguage: String? = nil
    ) -> BubbleContent {
        BubbleContent(message: message, translations: translations, preferredTranslation: nil, activeDisplayLangCode: chosen,
                      preferredAudioLangCode: audioLanguage, currentUserId: "moi", timeString: "14:31")
    }

    func test_aBubble_readsTheOriginal_thenTheVersionChosen() {
        let spanish = message("¿Quedamos a las 7?", language: "es")
        let french = translation(to: "fr", "On se retrouve à 19 h ?")

        XCTAssertEqual(bubble(spanish, translations: [french]).text?.version, SpokenVersion(language: "es", originalLanguage: "es"))
        XCTAssertEqual(bubble(spanish, translations: [french], chosen: "fr").text?.version, SpokenVersion(language: "fr", originalLanguage: "es"))
    }

    /// La piste d'un vocal est traduite, sa légende non : la voix de lecture suit le TEXTE affiché.
    func test_aBubble_whoseOnlyTrackIsTranslated_readsItsTextInTheOriginalLanguage() {
        let captioned = message("Escucha esto", language: "es")
        XCTAssertEqual(bubble(captioned, audioLanguage: "fr").text?.version, SpokenVersion(language: "es", originalLanguage: "es"))
    }

    func test_anEmojiHasNoLanguage() {
        XCTAssertEqual(bubble(message("🎉", language: "es")).text?.version, SpokenVersion())
    }

    func test_theBubbleLabel_isTheSameSentence_inBothComposers() throws {
        let spanish = bubble(message("¿Quedamos a las 7?", language: "es"))
        let label = MessageAccessibilityLabelComposer.compose(spanish, locale: french)

        XCTAssertTrue(String(label.characters).contains("en espagnol : ¿Quedamos a las 7?"), String(label.characters))
        XCTAssertEqual(runs(label)["¿Quedamos a las 7?"], "es")
        XCTAssertEqual(label.runs.filter { $0.languageIdentifier != nil }.count, 1, "ni l'auteur, ni la mention, ni l'heure")

        let twin = try String(contentsOf: AppSourceGuard.appRoot
            .appendingPathComponent("Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout+Accessibility.swift"), encoding: .utf8)
        XCTAssertTrue(twin.contains("MessageAccessibilityLabelComposer.spokenText(of: content"), "les deux bulles composent le texte au même endroit")
    }

    func test_theBubbleLabel_ofATranslation_saysItsOrigin() {
        let served = bubble(message("¿Quedamos?", language: "es"), translations: [translation(to: "fr", "On se voit ?")], chosen: "fr")
        let label = String(MessageAccessibilityLabelComposer.compose(served, locale: french).characters)
        XCTAssertTrue(label.contains("de l'espagnol : On se voit ?"), label)
    }
}
