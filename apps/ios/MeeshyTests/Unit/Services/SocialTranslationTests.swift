import Combine
import MeeshySDK
import XCTest
@testable import Meeshy

/// Ce qu'une publication, un commentaire ou une légende montre et demande (#26315) : l'original d'abord, puis le choix
/// fait sur CE contenu.
@MainActor
final class SocialTranslationTests: XCTestCase {

    private static func post(
        _ text: String = "Hello", language: String? = "en", translations: [String: String] = [:], isProtected: Bool = false
    ) -> TranslatableContent {
        TranslatableContent(
            target: .init(kind: .post, id: "p1"), place: .post(postId: "p1", commentId: nil), kind: .post,
            text: text, originalLanguage: language, translations: translations, isProtected: isProtected
        )
    }

    private struct Setup {
        let sut: SocialTranslation
        let service: MockTranslationRequestsService
        let socket: MockSocialSocket
        let center: TranslationRequestCenter
    }

    private static func makeSUT(signedIn: Bool = true) -> Setup {
        let service = MockTranslationRequestsService()
        let center = TranslationRequestCenter.isolated(service: service)
        let socket = MockSocialSocket()
        let reader = MeeshyUser(id: "lecteur", username: "lecteur", systemLanguage: "fr", deviceLocale: "fr")
        let sut = SocialTranslation(
            center: center, store: TranslationDisplayStore(suiteName: "meeshy.tests.social-translation.\(UUID().uuidString)"), socket: socket, reader: { signedIn ? reader : nil }, interfaceLanguage: { "fr" }, reread: { _, _ in nil }
        )
        return Setup(sut: sut, service: service, socket: socket, center: center)
    }

    func test_byDefault_theOriginalIsShown_evenWhenATranslationIsThere() {
        let setup = Self.makeSUT()
        let content = Self.post(translations: ["fr": "Bonjour"])

        XCTAssertNil(setup.sut.displayedLanguage(of: content))
        XCTAssertEqual(setup.sut.text(of: content), "Hello")
        XCTAssertEqual(setup.sut.action(for: content), .translate(language: "fr", state: .ready))
    }

    func test_show_aTranslationAlreadyThere_displaysIt_andAsksNothing() async throws {
        let setup = Self.makeSUT()
        let content = Self.post(translations: ["fr": "Bonjour"])

        setup.sut.show("fr", of: content)

        XCTAssertEqual(setup.sut.text(of: content), "Bonjour")
        XCTAssertEqual(setup.sut.action(for: content), .showOriginal)
        XCTAssertTrue(setup.center.ledger.requests(for: content.target).isEmpty)
    }

    func test_show_aMissingTranslation_asksForIt_andKeepsTheOriginalMeanwhile() {
        let setup = Self.makeSUT()
        let content = Self.post()
        setup.sut.appear(content)

        setup.sut.show("fr", of: content)

        XCTAssertEqual(setup.center.ledger.requests(for: content.target).map(\.targetLanguage), ["fr"])
        XCTAssertEqual(setup.sut.text(of: content), "Hello")
        XCTAssertEqual(setup.sut.action(for: content), .translate(language: "fr", state: .pending))
    }

    /// Une story lit ses textes un à un (#26316) : il lui faut la version choisie, pas un texte.
    func test_chosenVersion_isNilUntilAChoice_thenTheVersionOrTheOriginal() {
        let setup = Self.makeSUT()
        let content = Self.post(translations: ["fr": "Bonjour"])
        XCTAssertNil(setup.sut.chosenVersion(of: content, original: "original"))

        setup.sut.show("fr", of: content)
        XCTAssertEqual(setup.sut.chosenVersion(of: content, original: "original"), "fr")

        setup.sut.show(nil, of: content)
        XCTAssertEqual(setup.sut.chosenVersion(of: content, original: "original"), "original")
    }

    func test_theStoryOnScreen_receivesTheChoiceMadeElsewhere_evenAfterAStoryWithoutWords() {
        let setup = Self.makeSUT()
        let story = StoryItem(id: "s1", storyEffects: StoryEffects(textObjects: [StoryTextObject(id: "t", text: "Hello", translations: ["fr": "Bonjour"], sourceLanguage: "en")]))
        setup.sut.appear(nil)
        setup.sut.appear(TranslatableContent(story: story))

        XCTAssertTrue(setup.sut.shows(contentId: "s1"))
        setup.sut.display(language: "fr", contentId: "s1")
        XCTAssertEqual(setup.sut.chosen, "fr")
    }

    func test_theServedTranslation_isDisplayedOnTheRowThatAsked() async throws {
        let setup = Self.makeSUT()
        let content = Self.post()
        setup.sut.appear(content)
        setup.sut.show("fr", of: content)

        let arrival: SocketPostTranslationUpdatedData = JSONStub.decode(#"{"postId":"p1","language":"fr","translation":{"text":"Bonjour"}}"#)
        setup.socket.postTranslationUpdated.send(arrival)
        try await waitUntil { setup.sut.text(of: content) == "Bonjour" }

        XCTAssertEqual(setup.sut.action(for: content), .showOriginal)
    }

    func test_showOriginal_winsOverEverything() {
        let setup = Self.makeSUT()
        let content = Self.post(translations: ["fr": "Bonjour"])
        setup.sut.show("fr", of: content)

        setup.sut.show(nil, of: content)

        XCTAssertEqual(setup.sut.text(of: content), "Hello")
    }

    func test_anEditedText_forgetsTheChoice() {
        let setup = Self.makeSUT()
        setup.sut.appear(Self.post(translations: ["fr": "Bonjour"]))
        setup.sut.show("fr", of: Self.post(translations: ["fr": "Bonjour"]))

        let edited = Self.post("Hello again")
        setup.sut.follow(edited)

        XCTAssertNil(setup.sut.chosen)
        XCTAssertEqual(setup.sut.text(of: edited), "Hello again")
    }

    func test_protectedContent_isNeverAskedNorOffered() {
        let setup = Self.makeSUT()
        let content = Self.post(translations: ["fr": "Bonjour"], isProtected: true)

        setup.sut.show("fr", of: content)

        XCTAssertEqual(setup.sut.text(of: content), "Hello")
        XCTAssertFalse(setup.sut.offersSheet(for: content))
        XCTAssertTrue(setup.center.ledger.requests(for: content.target).isEmpty)
    }

    func test_signedOut_theAvailableVersionsStayReadable_nothingIsAsked() {
        let setup = Self.makeSUT(signedIn: false)
        XCTAssertTrue(setup.sut.offersSheet(for: Self.post(translations: ["fr": "Bonjour"])))
        XCTAssertFalse(setup.sut.offersSheet(for: Self.post()))
    }

    /// La voix d'une publication a ses pistes toutes faites : elle ne se demande pas, et la pilule ne parle pas d'elle.
    func test_aPostVoice_switchesTracks_butRequestsNothing() {
        let setup = Self.makeSUT()
        let voice = TranslatableContent(
            voice: .init(kind: .postMedia, id: "m1"), url: "original.m4a", spokenLanguage: "en", tracks: [],
            in: .post(postId: "p1", commentId: nil), isRequestable: false
        )
        setup.sut.appear(voice)

        setup.sut.show("fr", of: voice)

        XCTAssertTrue(setup.center.ledger.requests(for: voice.target).isEmpty)
        XCTAssertEqual(setup.sut.text(of: voice), "original.m4a")
    }

    private func waitUntil(_ condition: @escaping @MainActor () -> Bool) async throws {
        for _ in 0..<100 where !condition() { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertTrue(condition())
    }
}
