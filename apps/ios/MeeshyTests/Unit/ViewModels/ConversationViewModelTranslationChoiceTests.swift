import XCTest
import GRDB
@testable import Meeshy
import MeeshySDK
import MeeshyUI

/// Ce que « Voir en français » fait d'un message, et d'un groupe (#26314).
@MainActor
final class ConversationViewModelTranslationChoiceTests: XCTestCase {

    private let conversationId = "000000000000000000000077"

    private func makeSUT(_ messages: [Message], signedIn: Bool = true) throws -> ConversationViewModel {
        let auth = MockAuthManager()
        if signedIn { auth.simulateLoggedIn(user: MeeshyUser(id: "000000000000000000000088", username: "lecteur", systemLanguage: "fr", deviceLocale: "fr")) }
        let pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
        let sut = ConversationViewModel(
            conversationId: conversationId, authManager: auth, messageService: MockMessageService(),
            conversationService: MockConversationService(), reactionService: MockReactionService(), reportService: MockReportService(),
            messageSocket: MockMessageSocket(),
            dependencies: ConversationDependencies(
                persistence: MessagePersistenceActor(dbWriter: pool), encryptedEra: ConversationEncryptedEra(memory: EndToEndRegimeMemory(defaults: nil)),
                interfaceLanguages: PinnedInterfaceLanguage("fr")
            )
        )
        sut.translationRequests = .isolated()
        sut.messages = messages
        return sut
    }

    private func message(_ id: String, content: String = "Hello", language: String = "en") -> Message {
        Message(id: id, conversationId: conversationId, senderId: "p-1", content: content, originalLanguage: language)
    }

    private func french(_ id: String) -> MessageTranslation {
        MessageTranslation(id: "\(id)-fr", messageId: id, sourceLanguage: "en", targetLanguage: "fr",
                           translatedContent: "Bonjour", translationModel: "nllb", confidenceScore: nil)
    }

    private func translation(_ id: String, from source: String, to target: String) -> MessageTranslation {
        MessageTranslation(id: "\(id)-\(target)", messageId: id, sourceLanguage: source, targetLanguage: target,
                           translatedContent: "traduit \(id)", translationModel: "nllb", confidenceScore: nil)
    }

    /// Une langue que ce lecteur ne lit pas, quelle que soit celle du poste.
    private func foreignLanguage(for sut: ConversationViewModel) -> String {
        let read = Set(([sut.translationDesk.interfaceLanguage] + sut.preferredLanguages).map(MeeshyUser.normalizeLanguageForDedup))
        return ["de", "es", "it", "pt"].first { !read.contains($0) } ?? "de"
    }

    private func entry(
        _ id: String, to language: String, _ state: TranslationRequest.State, failure: TranslationRequest.Failure? = nil,
        isUnsent: Bool = false
    ) -> TranslationRequestLedger.Entry {
        TranslationRequestLedger.Entry(
            request: .fixture(.init(kind: .message, id: id), language: language, state: state, failure: failure),
            place: .message(conversationId: conversationId, messageId: id), isAnnounced: false, isUnsent: isUnsent)
    }

    private func asked(_ sut: ConversationViewModel) -> [String] {
        sut.translationRequests.ledger.entries.keys.sorted()
    }

    func test_byDefault_theOriginalIsShown_evenWhenATranslationIsThere() throws {
        let sut = try makeSUT([message("m1")])
        sut.messageTranslations["m1"] = [french("m1")]
        XCTAssertNil(sut.preferredTranslation(for: "m1"))
    }

    func test_showLanguage_translationThere_showsItAndAsksNothing() throws {
        let sut = try makeSUT([message("m1")])
        sut.messageTranslations["m1"] = [french("m1")]

        sut.showLanguage("fr", for: "m1")

        XCTAssertEqual(sut.preferredTranslation(for: "m1")?.translatedContent, "Bonjour")
        XCTAssertEqual(asked(sut), [])
    }

    func test_showLanguage_translationMissing_keepsTheOriginalAndAsks() throws {
        let sut = try makeSUT([message("m1")])

        sut.showLanguage("fr", for: "m1")

        XCTAssertNil(sut.preferredTranslation(for: "m1"))
        XCTAssertEqual(asked(sut), ["message|m1||fr"])
    }

    func test_showLanguage_nil_returnsToTheOriginal() throws {
        let sut = try makeSUT([message("m1")])
        sut.messageTranslations["m1"] = [french("m1")]
        sut.showLanguage("fr", for: "m1")

        sut.showLanguage(nil, for: "m1")

        XCTAssertNil(sut.preferredTranslation(for: "m1"))
        XCTAssertEqual(asked(sut), [])
    }

    // MARK: - Ce que VoiceOver entend du geste (#26430)

    @MainActor
    private final class SpokenLines {
        nonisolated deinit {}
        var lines: [String] = []
    }

    private func listen(to sut: ConversationViewModel) -> SpokenLines {
        let voice = SpokenLines()
        sut.translationVisit.speech = TranslationSpeech(locale: { Locale(identifier: "fr") }, say: { voice.lines.append($0) })
        sut.isMessageOnScreen = { _ in true }
        return voice
    }

    func test_aSuite_saysItsResultOnce_whateverTheNumberOfMessages() throws {
        let sut = try makeSUT([message("m1"), message("m2"), message("m3")])
        sut.messageTranslations = ["m1": [french("m1")], "m2": [french("m2")], "m3": [french("m3")]]
        let voice = listen(to: sut)

        sut.showLanguage("fr", inGroup: ["m3", "m2", "m1"])
        XCTAssertEqual(voice.lines, [TranslationOutcome.shown(in: "fr", locale: Locale(identifier: "fr"))])

        sut.showLanguage(nil, inGroup: ["m3", "m2", "m1"])
        XCTAssertEqual(voice.lines.count, 2)
        XCTAssertEqual(voice.lines.last, MeeshyTranslationMarkWords.toggleValue(mode: .original, locale: Locale(identifier: "fr")))
    }

    func test_aRequest_isSaidWhenItRuns_andWhenItFails() throws {
        let sut = try makeSUT([message("m1")])
        let voice = listen(to: sut)
        sut.showLanguage("fr", for: "m1")
        XCTAssertEqual(voice.lines, [])

        sut.adoptTranslations(underWay: ["m1": TranslationUnderWay(requests: [entry("m1", to: "fr", .running)])])
        sut.adoptTranslations(underWay: ["m1": TranslationUnderWay(requests: [entry("m1", to: "fr", .failed, failure: .timeout)])])

        XCTAssertEqual(voice.lines, [MeeshyTranslationMarkWords.pending(locale: Locale(identifier: "fr")),
                                     MeeshyTranslationMarkWords.retry(locale: Locale(identifier: "fr"))])
    }

    func test_anotherMessage_isNotSaid() throws {
        let sut = try makeSUT([message("m1"), message("m2")])
        let voice = listen(to: sut)
        sut.adoptTranslations(underWay: ["m2": TranslationUnderWay(requests: [entry("m2", to: "fr", .running)])])
        XCTAssertEqual(voice.lines, [])
    }

    func test_showLanguage_protectedMessage_asksNothing() throws {
        var veiled = message("m1")
        veiled.isBlurred = true
        var ephemeral = message("m2")
        ephemeral.expiresAt = Date().addingTimeInterval(60)
        let sut = try makeSUT([veiled, ephemeral])

        sut.showLanguage("fr", for: "m1")
        sut.showLanguage("fr", for: "m2")

        XCTAssertEqual(asked(sut), [])
    }

    func test_showLanguage_messageNotSentYet_asksNothing() throws {
        let sut = try makeSUT([message("cid_1")])
        sut.showLanguage("fr", for: "cid_1")
        XCTAssertEqual(asked(sut), [])
    }

    func test_showLanguage_withoutAnAccount_asksNothing() throws {
        let sut = try makeSUT([message("m1")], signedIn: false)
        sut.showLanguage("fr", for: "m1")
        XCTAssertEqual(asked(sut), [])
    }

    /// Un message que la personne sait lire garde sa version : le geste du groupe ne le touche pas.
    func test_showLanguage_inGroup_translatesOnlyWhatNeedsIt() throws {
        let sut = try makeSUT([])
        let language = sut.translationDesk.interfaceLanguage
        sut.messages = [
            message("m1", content: "Guten Tag", language: "de"), message("m2", content: "Salut", language: language),
            message("m3", content: "Danke", language: "de"),
        ]

        sut.showLanguage(language, inGroup: ["m1", "m2", "m3"])

        XCTAssertEqual(asked(sut).count, 2)
        XCTAssertNil(sut.bubbleLanguageSelections["m2"])
    }

    /// #26424 — le même toucher ramène toute la suite à l'original, sans rien redemander.
    func test_showLanguage_inGroup_sameTouchReturnsTheWholeGroupToTheOriginal() throws {
        let sut = try makeSUT([])
        let language = sut.translationDesk.interfaceLanguage
        let foreign = foreignLanguage(for: sut)
        sut.messages = [message("m1", content: "Guten Tag", language: foreign), message("m2", content: "Danke", language: foreign)]
        sut.messageTranslations = ["m1": [translation("m1", from: foreign, to: language)], "m2": [translation("m2", from: foreign, to: language)]]
        sut.showLanguage(language, inGroup: ["m2", "m1"])
        XCTAssertEqual(["m1", "m2"].compactMap { sut.preferredTranslation(for: $0)?.messageId }, ["m1", "m2"])

        sut.showLanguage(nil, inGroup: ["m2", "m1"])

        XCTAssertTrue(["m1", "m2"].allSatisfy { sut.preferredTranslation(for: $0) == nil })
        XCTAssertEqual(asked(sut), [])
    }

    /// #26424 — un message voilé ne porte pas la marque et ne suit pas le geste de sa suite.
    func test_showLanguage_inGroup_aVeiledMemberDoesNotFollow() throws {
        let sut = try makeSUT([])
        let language = sut.translationDesk.interfaceLanguage
        let foreign = foreignLanguage(for: sut)
        var veiled = message("m2", content: "Geheim", language: foreign)
        veiled.isBlurred = true
        sut.messages = [message("m1", content: "Guten Tag", language: foreign), veiled]

        sut.showLanguage(language, inGroup: ["m2", "m1"])

        XCTAssertEqual(sut.translationAction(for: veiled), TranslationAction.none)
        XCTAssertNil(sut.bubbleLanguageSelections["m2"])
        XCTAssertEqual(asked(sut).count, 1, "seul le message lisible en clair demande sa version")
    }

    /// #26424 — chaque membre prend la version que SA propre action propose : prête, elle se montre ; absente, elle se demande.
    func test_showLanguage_inGroup_eachMemberTakesItsOwnVersion() throws {
        let sut = try makeSUT([])
        let language = sut.translationDesk.interfaceLanguage
        let foreign = foreignLanguage(for: sut)
        sut.messages = [message("m1", content: "Guten Tag", language: foreign), message("m2", content: "Danke", language: foreign)]
        sut.messageTranslations["m2"] = [translation("m2", from: foreign, to: language)]

        sut.showLanguage(language, inGroup: ["m2", "m1"])

        XCTAssertEqual(sut.preferredTranslation(for: "m2")?.messageId, "m2")
        XCTAssertNil(sut.preferredTranslation(for: "m1"))
        XCTAssertEqual(asked(sut).count, 1)
    }

    /// #26424 — le toucher qui ramène la suite à l'original retire aussi le choix d'un membre qui attendait encore sa
    /// version : arrivée après, elle ne s'affiche pas seule au milieu d'une suite rendue à l'original.
    func test_showLanguage_inGroup_returningToTheOriginal_withdrawsTheChoiceOfAMemberStillWaiting() throws {
        let sut = try makeSUT([])
        let language = sut.translationDesk.interfaceLanguage
        let foreign = foreignLanguage(for: sut)
        sut.messages = [message("m1", content: "Guten Tag", language: foreign), message("m2", content: "Danke", language: foreign)]
        sut.messageTranslations["m2"] = [translation("m2", from: foreign, to: language)]
        sut.showLanguage(language, inGroup: ["m2", "m1"])
        sut.translationsUnderWay["m1"] = TranslationUnderWay(requests: [entry("m1", to: language, .running)])

        sut.showLanguage(nil, inGroup: ["m2", "m1"])
        sut.messageTranslations["m1"] = [translation("m1", from: foreign, to: language)]

        XCTAssertTrue(["m1", "m2"].allSatisfy { sut.preferredTranslation(for: $0) == nil },
                      "la version arrivée après le retour ne s'affiche pas seule")
        XCTAssertEqual(asked(sut).count, 1, "rendre l'original ne redemande rien")
    }

    func test_display_fromAPill_showsTheLanguageAndClosesTheWait() throws {
        let sut = try makeSUT([message("m1")])
        sut.messageTranslations["m1"] = [french("m1")]

        sut.display(language: "fr", contentId: "m1")

        XCTAssertEqual(sut.preferredTranslation(for: "m1")?.translatedContent, "Bonjour")
    }

    // MARK: - Un vocal dont le lecteur offre la langue (#26779)

    /// Il ne porte pas la marque de la suite, elle passe au texte ; il suit pourtant son geste.
    func test_aVoiceTheReaderOffers_bearsNoMark_butStillFollowsItsSuite() throws {
        let sut = try makeSUT([])
        let language = sut.translationDesk.interfaceLanguage
        let foreign = foreignLanguage(for: sut)
        let voice = Message(id: "v1", conversationId: conversationId, senderId: "p-1", content: "", originalLanguage: foreign,
                            attachments: [MessageAttachment(id: "a1", fileName: "voix.m4a", mimeType: "audio/mp4", fileSize: 1)])
        sut.messages = [message("m1", content: "Guten Tag", language: foreign), voice]
        sut.messageTranslations["m1"] = [translation("m1", from: foreign, to: language)]
        let heard = MessageTranslatedAudio(id: "t1", attachmentId: "a1", targetLanguage: language, url: "https://cdn.meeshy.me/v.m4a", transcription: "Salut",
                                           durationMs: 1_000, format: "m4a", cloned: false, quality: 1, ttsModel: "tts")
        sut.messageTranslatedAudios["v1"] = [heard]

        XCTAssertEqual(sut.translationAction(for: voice), .translate(language: language, state: .ready))
        XCTAssertEqual(VoiceTranslationMark.shown(for: voice, in: sut), TranslationAction.none)
        XCTAssertEqual(VoiceTranslationMark.shown(for: sut.messages[0], in: sut), .translate(language: language, state: .ready), "un texte garde la sienne")

        sut.showLanguage(language, inGroup: ["m1", "v1"])

        XCTAssertEqual(sut.bubbleLanguageSelections["v1"]?.activeDisplayLangCode, language)
        XCTAssertEqual(sut.translationAction(for: voice), .showOriginal)
        XCTAssertEqual(VoiceTranslationMark.shown(for: voice, in: sut), TranslationAction.none, "le drapeau de l'original est au lecteur")

        sut.messageTranslatedAudios["v1"] = []
        sut.showLanguage(nil, for: "v1")
        XCTAssertEqual(VoiceTranslationMark.shown(for: voice, in: sut), .translate(language: language, state: .request), "sans piste, la marque reste")
    }

    // MARK: - Ce qui arrive à la demande (#26426)

    func test_translationAction_saysWhatHappensToTheRequest() throws {
        let sut = try makeSUT([])
        let language = sut.translationDesk.interfaceLanguage
        let foreign = message("m1", content: "Guten Tag", language: foreignLanguage(for: sut))
        sut.messages = [foreign]
        func action(_ underWay: TranslationUnderWay) -> TranslationAction {
            sut.translationsUnderWay["m1"] = underWay
            return sut.translationAction(for: foreign)
        }

        XCTAssertEqual(action(.init(requests: [entry("m1", to: language, .pending, isUnsent: true)], isOnline: false)),
                       .translate(language: language, state: .waiting))
        XCTAssertEqual(action(.init(requests: [entry("m1", to: language, .running)])),
                       .translate(language: language, state: .pending, stage: .text))
        XCTAssertEqual(action(.init(requests: [entry("m1", to: language, .failed, failure: .timeout)])),
                       .translate(language: language, state: .failed))
        XCTAssertEqual(action(.init(requests: [entry("m1", to: language, .failed, failure: .unsupportedPair)])),
                       .translate(language: language, state: .unavailable))
    }

    /// La clé d'une demande ne porte pas la version du texte : un échec d'avant la modification ne dit rien du texte neuf.
    func test_translationAction_afterAnEdit_forgetsTheFailureOfTheFormerText() throws {
        let sut = try makeSUT([])
        let language = sut.translationDesk.interfaceLanguage
        var edited = message("m1", content: "Guten Abend", language: foreignLanguage(for: sut))
        edited.editedAt = Date(timeIntervalSince1970: 20_000)
        sut.messages = [edited]
        sut.translationsUnderWay["m1"] = TranslationUnderWay(requests: [entry("m1", to: language, .failed, failure: .timeout)])

        XCTAssertEqual(sut.translationAction(for: edited), .translate(language: language, state: .request))
    }

    func test_showLanguage_inGroup_onAFailure_asksAgain() throws {
        let sut = try makeSUT([])
        let language = sut.translationDesk.interfaceLanguage
        sut.messages = [message("m1", content: "Guten Tag", language: foreignLanguage(for: sut))]
        sut.translationsUnderWay["m1"] = TranslationUnderWay(requests: [entry("m1", to: language, .failed, failure: .timeout)])

        sut.showLanguage(language, inGroup: ["m1"])

        XCTAssertEqual(asked(sut).count, 1)
    }
}
