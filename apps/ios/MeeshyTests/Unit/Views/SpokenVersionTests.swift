import XCTest
import MeeshySDK
import MeeshyUI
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
        XCTAssertEqual(String(phrase.prefix(1)), phrase.prefix(1).lowercased(), "la mention suit le nom de l'auteur, sans majuscule")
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

/// Ce que l'écran voile, retient ou a perdu ne se dit pas : ni le texte, ni sa traduction, ni sa langue (#26430).
@MainActor
final class VeiledContentSpeechTests: XCTestCase {

    private let french = Locale(identifier: "fr_FR")
    private static let secret = "El código es 4812"
    private static let translated = "Le code est 4812"

    private func message(attachments: [MessageAttachment] = []) -> Message {
        Message(id: "m1", conversationId: "c1", senderId: "p-1", content: Self.secret, originalLanguage: "es", attachments: attachments)
    }

    private func bubble(_ message: Message) -> BubbleContent {
        BubbleContent(
            message: message,
            translations: [MessageTranslation(id: "t-fr", messageId: "m1", sourceLanguage: "es", targetLanguage: "fr",
                                              translatedContent: Self.translated, translationModel: "nllb", confidenceScore: nil)],
            preferredTranslation: nil,
            translationOffer: TranslationOffer(settings: .init(), interfaceLanguage: "fr", readerLanguages: ["fr"], canRequest: true),
            activeDisplayLangCode: "fr", currentUserId: "moi", timeString: "14:31"
        )
    }

    private func label(_ content: BubbleContent) -> String {
        String(MessageAccessibilityLabelComposer.compose(content, locale: french).characters)
    }

    private func assertSaysNothing(of content: BubbleContent, file: StaticString = #filePath, line: UInt = #line) {
        let said = MessageAccessibilityLabelComposer.compose(content, locale: french)
        XCTAssertFalse(String(said.characters).contains("4812"), String(said.characters), file: file, line: line)
        XCTAssertFalse(String(said.characters).contains("espagnol"), String(said.characters), file: file, line: line)
        XCTAssertNil(said.runs.first { $0.languageIdentifier != nil }, file: file, line: line)
        let action: TranslationAction = content.translation?.action ?? TranslationAction.none
        XCTAssertEqual(action, TranslationAction.none, "aucun geste de traduction", file: file, line: line)
    }

    func test_anOrdinaryMessage_isSaid_andOffersItsOriginal() {
        let content = bubble(message())
        XCTAssertTrue(label(content).contains(Self.translated), label(content))
        XCTAssertEqual(content.translation?.action, .showOriginal)
    }

    func test_aBlurredMessage_saysNeitherItsTranslationNorItsLanguage() {
        var blurred = message()
        blurred.isBlurred = true
        assertSaysNothing(of: bubble(blurred))
    }

    /// Le serveur vide le texte d'un message supprimé ; sa traduction pouvait rester en mémoire et se dire à sa place.
    func test_aDeletedMessage_saysItIsGone_neverItsTranslation() {
        var deleted = message()
        deleted.content = ""
        deleted.deletedAt = Date()
        let content = bubble(deleted)
        assertSaysNothing(of: content)
        XCTAssertNil(content.text)
        XCTAssertTrue(label(content).contains(String(localized: "bubble.system.deleted", defaultValue: "Message supprimé", bundle: .main)))
    }

    func test_anExpiredMessage_saysNothingOfItsText() {
        var expired = message()
        expired.expiresAt = Date(timeIntervalSinceNow: -60)
        assertSaysNothing(of: bubble(expired))
    }

    func test_aBlurredMessage_namesNeitherItsFileNorWhatItQuotes() {
        var blurred = message(attachments: [
            MessageAttachment(id: "a1", fileName: "contrat-secret.pdf", originalName: "contrat-secret.pdf", mimeType: "application/pdf", fileSize: 1)
        ])
        blurred.replyTo = ReplyReference(messageId: "m0", authorName: "Lucía", previewText: "¿Cuál es el código?")
        blurred.isBlurred = true

        let veiled = label(bubble(blurred))
        XCTAssertFalse(veiled.contains("contrat-secret"), veiled)
        XCTAssertFalse(veiled.contains("Cuál es"), veiled)
        XCTAssertTrue(veiled.contains("Lucía"), veiled)

        blurred.isBlurred = false
        let clear = label(bubble(blurred))
        XCTAssertTrue(clear.contains("contrat-secret") && clear.contains("Cuál es"), clear)
    }

    /// Une bulle fusionne ses enfants : un lien voilé y laisserait son nom si le voile ne le taisait pas aussi.
    func test_theVeil_silencesWhatItCovers_inBothSkins() throws {
        let veils = ["Main/Views/Bubble/BubbleBlurRevealLifecycle.swift": ".accessibilityHidden(shouldBlur)",
                     "Focal/Row/FocalProtectedContent.swift": ".accessibilityHidden(isMasked)"]
        for (path, veil) in veils {
            let code = AppSourceGuard.stripComments(try String(
                contentsOf: AppSourceGuard.appRoot.appendingPathComponent("Meeshy/Features/\(path)"), encoding: .utf8))
            XCTAssertTrue(code.contains(veil), path)
        }
    }

    func test_theReplyBanner_ofABlurredComment_namesTheVeil() {
        let blurred = FeedComment(author: "Lucía", content: Self.secret, effectFlags: Int(MessageEffectFlags.blurred.rawValue),
                                  originalLanguage: "es", translatedContent: Self.translated)
        XCTAssertFalse(CommentVeilRules.quoted(blurred).contains("4812"))
        XCTAssertFalse(CommentVeilRules.quoted(blurred).isEmpty)
        XCTAssertNil(CommentVeilRules.translatedFrom(blurred), "l'aperçu ne dit pas sa langue")
        XCTAssertEqual(CommentVeilRules.quoted(FeedComment(author: "Lucía", content: "Hola")), "Hola")
        XCTAssertEqual(CommentVeilRules.translatedFrom(FeedComment(author: "Lucía", content: "Hola", originalLanguage: "es", translatedContent: "Salut")), "es")
    }
}
