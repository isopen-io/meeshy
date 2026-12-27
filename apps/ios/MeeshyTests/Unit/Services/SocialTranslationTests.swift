import Combine
import MeeshySDK
import MeeshyUI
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
        let network: FakeNetworkMonitor
        let displays: TranslationDisplayStore
        let accounts: AccountWrites
        let voice: SpokenLines
    }

    @MainActor
    private final class SpokenLines {
        nonisolated deinit {}
        var lines: [String] = []
    }

    @MainActor
    private final class AccountWrites {
        nonisolated deinit {}
        var preferences = ApplicationPreferences()
    }

    private static func makeSUT(
        signedIn: Bool = true, isOnline: Bool = true, announcer: (any TranslationAnnouncing)? = nil
    ) -> Setup {
        let service = MockTranslationRequestsService()
        let network = FakeNetworkMonitor(isOnline: isOnline)
        let center = TranslationRequestCenter.isolated(service: service, announcer: announcer)
        let socket = MockSocialSocket()
        let reader = MeeshyUser(id: "lecteur", username: "lecteur", systemLanguage: "fr", deviceLocale: "fr")
        let displays = TranslationDisplayStore(suiteName: "meeshy.tests.social-translation.\(UUID().uuidString)")
        let accounts = AccountWrites()
        let voice = SpokenLines()
        let sut = SocialTranslation(
            center: center, store: displays, socket: socket, reader: { signedIn ? reader : nil }, interfaceLanguage: { "fr" }, reread: { _, _ in nil }, network: network,
            settingWriter: TranslationSettingWriter(updateAccount: { $0(&accounts.preferences) }, sayRefused: {}),
            speech: TranslationSpeech(locale: { Locale(identifier: "fr") }, say: { voice.lines.append($0) })
        )
        return Setup(sut: sut, service: service, socket: socket, center: center, network: network, displays: displays, accounts: accounts, voice: voice)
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

    /// #26430 — VoiceOver apprend ce que le geste a donné, une fois, puis le retour.
    func test_theResultOfTheGesture_isSaidOnce() async throws {
        let setup = Self.makeSUT()
        setup.service.answeredAt = Date()
        let content = Self.post()
        setup.sut.appear(content)
        setup.sut.show("fr", of: content)
        try await waitUntil { !setup.voice.lines.isEmpty }
        XCTAssertEqual(setup.voice.lines, [MeeshyTranslationMarkWords.pending(locale: Locale(identifier: "fr"))])

        let arrival: SocketPostTranslationUpdatedData = JSONStub.decode(#"{"postId":"p1","language":"fr","translation":{"text":"Bonjour"}}"#)
        setup.socket.postTranslationUpdated.send(arrival)
        try await waitUntil { setup.voice.lines.count == 2 }
        XCTAssertEqual(setup.voice.lines.last, TranslationOutcome.shown(in: "fr", locale: Locale(identifier: "fr")))
    }

    func test_aVersionThatArrivesUnasked_isNotSaid() async throws {
        let setup = Self.makeSUT()
        let content = Self.post()
        setup.sut.appear(content)
        let arrival: SocketPostTranslationUpdatedData = JSONStub.decode(#"{"postId":"p1","language":"fr","translation":{"text":"Bonjour"}}"#)
        setup.socket.postTranslationUpdated.send(arrival)
        try await waitUntil { setup.sut.arrived["fr"] != nil }
        XCTAssertEqual(setup.voice.lines, [])
    }

    /// La voix de lecture suit la version affichée (#26430).
    func test_theReadingLanguage_isTheOneDisplayed() {
        let setup = Self.makeSUT()
        let content = Self.post(translations: ["fr": "Bonjour"])
        XCTAssertEqual(setup.sut.version(of: content), SpokenVersion(language: "en", originalLanguage: "en"))
        setup.sut.show("fr", of: content)
        XCTAssertEqual(setup.sut.version(of: content), SpokenVersion(language: "fr", originalLanguage: "en"))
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

    // MARK: - La rangée de réglage de la feuille (#26428)

    func test_sheet_rulesTheAccount_andTheContentBehindFollows() async throws {
        let setup = Self.makeSUT()
        let content = Self.post(translations: ["fr": "Bonjour"])
        setup.sut.appear(content)
        XCTAssertEqual(setup.sut.sheetLaw(for: content, isOnline: true).setting, .account(isOn: false, language: "fr", writes: "translated"))

        setup.displays.adoptAccount("translated")
        try await waitUntil { setup.sut.text(of: content) == "Bonjour" }

        XCTAssertEqual(setup.sut.sheetLaw(for: content, isOnline: true).setting, .account(isOn: true, language: "fr", writes: "original"))
    }

    func test_sheet_withoutAnAccount_hasNoSettingRow() {
        let setup = Self.makeSUT(signedIn: false)
        XCTAssertNil(setup.sut.sheetLaw(for: Self.post(), isOnline: true).setting)
    }

    func test_switchingTheRow_writesTheAccountChoice_withItsLanguage() {
        let setup = Self.makeSUT()
        setup.sut.change(.account(isOn: false, language: "fr", writes: "translated"), of: Self.post())
        XCTAssertEqual(setup.accounts.preferences.translationDisplay, "translated")
        XCTAssertEqual(setup.accounts.preferences.translationLanguage, "fr")

        setup.sut.change(.account(isOn: true, language: "fr", writes: "original"), of: Self.post())
        XCTAssertEqual(setup.accounts.preferences.translationDisplay, "original")
    }

    /// La voix d'un message, en plein écran : elle vit dans une conversation, et c'est elle que la rangée règle.
    func test_voiceOfAMessage_isRuledByItsConversation() async throws {
        let setup = Self.makeSUT()
        let voice = TranslatableContent(
            target: .init(kind: .attachment, id: "v1"), place: .message(conversationId: "c1", messageId: "m1"), kind: .voice,
            text: "Hello", originalLanguage: "en", translations: ["fr": "Bonjour"]
        )
        setup.sut.appear(voice)
        XCTAssertEqual(setup.sut.sheetLaw(for: voice, isOnline: true).setting, .conversation(isOn: false, writes: "translated"))

        setup.displays.adoptConversations(["c1": "translated"])
        try await waitUntil { setup.sut.displayedLanguage(of: voice) == "fr" }

        XCTAssertEqual(setup.sut.sheetLaw(for: voice, isOnline: true).setting, .conversation(isOn: true, writes: "inherit"))
    }

    private func waitUntil(_ condition: @escaping @MainActor () -> Bool) async throws {
        for _ in 0..<100 where !condition() { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertTrue(condition())
    }

    // MARK: - Ce qui arrive à la demande (#26426)

    @MainActor
    private final class PillRecord {
        nonisolated deinit {}
        var pills: [TranslationAnnouncer.Pill] = []
    }

    private func eventually(_ what: String, until isDone: () -> Bool) async throws {
        for _ in 0..<200 where !isDone() { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertTrue(isDone(), what)
    }

    func test_askedOffline_waitsForTheNetwork_thenRunsWhenItReturns() async throws {
        let setup = Self.makeSUT(isOnline: false)
        setup.service.answer = .failure(URLError(.notConnectedToInternet))
        let content = Self.post()
        setup.sut.appear(content)

        setup.sut.show("fr", of: content)
        XCTAssertEqual(setup.sut.action(for: content), .translate(language: "fr", state: .waiting))

        setup.network.offlineTransitions.send(false)
        try await eventually("la marque suit le retour du réseau") {
            setup.sut.action(for: content) == .translate(language: "fr", state: .pending)
        }
    }

    func test_aRowWithoutARequest_isNotRedrawnByTheNetwork() {
        let setup = Self.makeSUT(isOnline: false)
        setup.sut.appear(Self.post())
        XCTAssertEqual(setup.sut.underWay, TranslationUnderWay())
    }

    func test_aRowWhoseRequestIsAtTheServer_isNotRedrawnByTheNetwork() {
        let setup = Self.makeSUT(isOnline: false)
        let content = Self.post()
        setup.sut.appear(content)

        setup.center.receive(.fixture(content.target, state: .running))

        XCTAssertEqual(setup.sut.underWay.requests.count, 1)
        XCTAssertTrue(setup.sut.underWay.isOnline)
    }

    func test_aFailure_saysRetry_andTheSameGestureAsksAgain() async throws {
        let setup = Self.makeSUT()
        let content = Self.post()
        setup.sut.appear(content)
        setup.sut.show("fr", of: content)
        try await eventually("la première demande part") { !setup.service.asked.isEmpty }

        setup.center.receive(.fixture(content.target, state: .failed, failure: .timeout, at: Date()))
        XCTAssertEqual(setup.sut.action(for: content), .translate(language: "fr", state: .failed))

        let before = setup.service.asked.count
        setup.sut.show("fr", of: content)
        XCTAssertEqual(setup.sut.action(for: content), .translate(language: "fr", state: .pending))
        try await eventually("la demande repart") { setup.service.asked.count > before }
    }

    func test_aFinalFailure_saysUnavailable() {
        let setup = Self.makeSUT()
        let content = Self.post()
        setup.sut.appear(content)
        setup.sut.show("fr", of: content)

        setup.center.receive(.fixture(content.target, state: .failed, failure: .unsupportedPair, at: Date()))

        XCTAssertEqual(setup.sut.action(for: content), .translate(language: "fr", state: .unavailable))
    }

    /// L'échec que la marque montre sous les yeux est tenu pour annoncé : aucune pilule, ni alors ni plus tard. Celui
    /// d'un contenu qu'on a quitté garde la sienne, une fois.
    func test_aFailureUnderTheEyes_isHeldAsAnnounced_andOneLeftBehindKeepsItsPill() async throws {
        let record = PillRecord()
        let setup = Self.makeSUT(announcer: TranslationAnnouncer(show: { pill, _ in record.pills.append(pill) }))
        let content = Self.post()
        setup.sut.appear(content)
        setup.sut.show("fr", of: content)

        setup.center.receive(.fixture(content.target, state: .failed, failure: .timeout, at: Date()))

        XCTAssertEqual(setup.sut.action(for: content), .translate(language: "fr", state: .failed))
        XCTAssertEqual(setup.center.ledger.entries(for: content.target).map(\.isAnnounced), [true])
        await setup.center.sync()
        try await Task.sleep(for: TranslationAnnouncer.grouping + .milliseconds(200))
        XCTAssertEqual(record.pills, [])

        setup.sut.show("fr", of: content)
        setup.sut.leave()
        setup.center.receive(.fixture(content.target, state: .failed, failure: .timeout, at: Date().addingTimeInterval(60)))
        try await Task.sleep(for: TranslationAnnouncer.grouping + .milliseconds(200))
        XCTAssertEqual(record.pills.map(\.tone), [.error])
    }
}
