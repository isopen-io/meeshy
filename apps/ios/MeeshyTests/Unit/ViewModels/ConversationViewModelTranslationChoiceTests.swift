import XCTest
import GRDB
@testable import Meeshy
import MeeshySDK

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

    func test_display_fromAPill_showsTheLanguageAndClosesTheWait() throws {
        let sut = try makeSUT([message("m1")])
        sut.messageTranslations["m1"] = [french("m1")]

        sut.display(language: "fr", contentId: "m1")

        XCTAssertEqual(sut.preferredTranslation(for: "m1")?.translatedContent, "Bonjour")
    }
}
