import XCTest
import GRDB
@testable import Meeshy
import MeeshySDK

/// Le réglage de traduction d'une conversation, vu de son fil : la rangée de la feuille (#26428) et l'offre au-dessus du
/// champ (#26427).
@MainActor
final class ConversationThreadTranslationSettingTests: XCTestCase {

    private let conversationId = "000000000000000000000077"

    private struct Setup {
        let thread: ConversationViewModel
        let displays: TranslationDisplayStore
        let writer: ConvListTestPreferenceWriter
        let memory: ConversationTranslationOfferMemory
        let refusals: Refusals
    }

    @MainActor
    private final class Refusals {
        nonisolated deinit {}
        var count = 0
    }

    private func makeSetup(
        signedIn: Bool = true, anonymousSession: AnonymousSessionContext? = nil, encryptionMode: String? = nil
    ) throws -> Setup {
        let auth = MockAuthManager()
        if signedIn { auth.simulateLoggedIn(user: MeeshyUser(id: "000000000000000000000088", username: "lecteur", systemLanguage: "fr", deviceLocale: "fr")) }
        let pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
        let suite = "meeshy.tests.thread-setting.\(UUID().uuidString)"
        let displays = TranslationDisplayStore(suiteName: suite)
        let memory = ConversationTranslationOfferMemory(defaults: try XCTUnwrap(UserDefaults(suiteName: suite)))
        addTeardownBlock { UserDefaults.standard.removePersistentDomain(forName: suite) }
        let writer = ConvListTestPreferenceWriter()
        let store = ConversationStore(
            preferenceService: writer, conversationService: ConvListTestLifecycleWriter(),
            outbox: ConversationStateOutbox(dbPath: FileManager.default.temporaryDirectory.appendingPathComponent("thread-setting-\(UUID().uuidString).db").path),
            translationDisplays: displays
        )
        let refusals = Refusals()
        let thread = ConversationViewModel(
            conversationId: conversationId, anonymousSession: anonymousSession, authManager: auth, messageService: MockMessageService(),
            conversationService: MockConversationService(), reactionService: MockReactionService(), reportService: MockReportService(),
            messageSocket: MockMessageSocket(),
            dependencies: ConversationDependencies(
                persistence: MessagePersistenceActor(dbWriter: pool), encryptedEra: ConversationEncryptedEra(memory: EndToEndRegimeMemory(defaults: nil)),
                interfaceLanguages: PinnedInterfaceLanguage("fr"), translationOfferMemory: memory,
                translationSettings: TranslationSettingWriter(store: store, sayRefused: { refusals.count += 1 })
            ),
            networkMonitor: FakeNetworkMonitor()
        )
        thread.translationRequests = .isolated()
        thread.translationDisplays = displays
        thread.currentConversation = MeeshyConversation(id: conversationId, identifier: conversationId, encryptionMode: encryptionMode)
        return Setup(thread: thread, displays: displays, writer: writer, memory: memory, refusals: refusals)
    }

    private func message(_ id: String, from sender: String, content: String = "Hello", language: String = "en") -> Message {
        Message(id: id, conversationId: conversationId, senderId: sender, content: content, originalLanguage: language)
    }

    /// Deux suites : « a1, a2 » d'une personne, puis « b1 » d'une autre.
    private func twoSuites() -> [Message] {
        [message("a1", from: "p-1"), message("a2", from: "p-1"), message("b1", from: "p-2")]
    }

    private func waitUntil(_ condition: @MainActor () -> Bool) async {
        for _ in 0..<200 where !condition() { try? await Task.sleep(for: .milliseconds(10)) }
        XCTAssertTrue(condition())
    }

    // MARK: - La rangée de la feuille (#26428)

    func test_sheet_rulesTheConversation_andFollowsWhatTheAccountGives() throws {
        let setup = try makeSetup()
        let hello = message("a1", from: "p-1")
        setup.thread.messages = [hello]
        let row = { setup.thread.translationDesk.sheetLaw(for: hello, isOnline: true).setting }

        XCTAssertEqual(row(), .conversation(isOn: false, writes: "translated"))
        setup.displays.adoptConversations([conversationId: "translated"])
        XCTAssertEqual(row(), .conversation(isOn: true, writes: "inherit"))
        setup.displays.adoptAccount("translated")
        XCTAssertEqual(row(), .conversation(isOn: true, writes: "original"))
    }

    func test_sheet_withoutAnAccount_hasNoSettingRow() throws {
        let hello = message("a1", from: "p-1")
        let signedOut = try makeSetup(signedIn: false)
        signedOut.thread.messages = [hello]
        XCTAssertNil(signedOut.thread.translationDesk.sheetLaw(for: hello, isOnline: true).setting)

        let guest = try makeSetup(anonymousSession: AnonymousSessionContext(
            sessionToken: "t", participantId: "p", permissions: ParticipantPermissions(), linkId: "mshy_t", conversationId: conversationId))
        guest.thread.messages = [hello]
        XCTAssertNil(guest.thread.translationDesk.sheetLaw(for: hello, isOnline: true).setting)
    }

    func test_switchingTheRow_writesWhatTheLawSaid_andTheThreadFollows() async throws {
        let setup = try makeSetup()
        XCTAssertEqual(setup.thread.displayedLanguages, [])

        setup.thread.translationDesk.change(.conversation(isOn: false, writes: "translated"))

        await waitUntil { setup.displays.settings(for: conversationId).conversation == .translated }
        XCTAssertEqual(setup.thread.displayedLanguages, ["fr"])
        XCTAssertEqual(setup.refusals.count, 0)
    }

    func test_refusedByTheGateway_theSettingComesBack_andThePersonIsTold() async throws {
        let setup = try makeSetup()
        setup.writer.errorToThrow = MeeshyError.server(statusCode: 403, message: "refusé")

        setup.thread.translationDesk.change(.conversation(isOn: false, writes: "translated"))

        await waitUntil { setup.refusals.count == 1 }
        XCTAssertEqual(setup.displays.settings(for: conversationId).conversation, .unset)
    }

    // MARK: - L'offre (#26427)

    func test_secondSuiteTranslated_offersToAlwaysTranslate() throws {
        let setup = try makeSetup()
        setup.thread.messages = twoSuites()
        setup.thread.translationVisit.placeIs(onScreen: true)

        setup.thread.showLanguage("fr", inGroup: ["a1", "a2"])
        XCTAssertEqual(setup.thread.translationVisit.offer, .none)
        setup.thread.showLanguage("fr", for: "b1")

        XCTAssertEqual(setup.thread.translationVisit.offer, .offer)
        XCTAssertTrue(setup.memory.wasShown(conversationId, to: "000000000000000000000088"))
    }

    func test_returningToTheOriginal_isNotAnotherSuite() throws {
        let setup = try makeSetup()
        setup.thread.messages = twoSuites()
        setup.thread.translationVisit.placeIs(onScreen: true)

        setup.thread.showLanguage("fr", for: "a1")
        setup.thread.showLanguage(nil, for: "b1")

        XCTAssertEqual(setup.thread.translationVisit.offer, .none)
    }

    func test_guest_isOfferedNothing() throws {
        let setup = try makeSetup(signedIn: false)
        setup.thread.messages = twoSuites()
        setup.thread.translationVisit.placeIs(onScreen: true)
        setup.thread.showLanguage("fr", for: "a1")
        setup.thread.showLanguage("fr", for: "b1")
        XCTAssertEqual(setup.thread.translationVisit.offer, .none)
    }

    func test_endToEndConversation_withoutACapableDevice_isOfferedNothing() throws {
        let setup = try makeSetup(encryptionMode: "e2ee")
        setup.thread.messages = twoSuites()
        setup.thread.translationVisit.placeIs(onScreen: true)
        setup.thread.showLanguage("fr", for: "a1")
        setup.thread.showLanguage("fr", for: "b1")
        XCTAssertEqual(setup.thread.translationVisit.offer, .none)
        XCTAssertFalse(setup.memory.wasShown(conversationId, to: "000000000000000000000088"))
    }

    func test_activate_translatesTheThread_andUndoReturnsToTheGeneralSetting() async throws {
        let setup = try makeSetup()
        setup.thread.messages = twoSuites()
        setup.thread.translationVisit.placeIs(onScreen: true)
        setup.thread.showLanguage("fr", for: "a1")
        setup.thread.showLanguage("fr", for: "b1")

        setup.thread.translationVisit.tell(.activate)
        await waitUntil { setup.displays.settings(for: conversationId).conversation == .translated }

        try await Task.sleep(for: .milliseconds(500))
        setup.thread.translationVisit.tell(.undo)
        await waitUntil { setup.displays.settings(for: conversationId).conversation == .unset }
        XCTAssertEqual(setup.thread.translationVisit.offer, .none)
    }

    func test_sendingAMessage_removesTheOffer() async throws {
        let setup = try makeSetup()
        setup.thread.messages = twoSuites()
        setup.thread.translationVisit.placeIs(onScreen: true)
        setup.thread.showLanguage("fr", for: "a1")
        setup.thread.showLanguage("fr", for: "b1")
        XCTAssertEqual(setup.thread.translationVisit.offer, .offer)

        _ = await setup.thread.send(OutgoingMessage(
            conversationId: ConversationID(conversationId), content: "Salut", relation: .none, attachments: .none, originalLanguage: "fr"))

        XCTAssertEqual(setup.thread.translationVisit.offer, .none)
    }

    func test_leavingTheThread_removesTheOffer() throws {
        let setup = try makeSetup()
        setup.thread.messages = twoSuites()
        setup.thread.translationVisit.placeIs(onScreen: true)
        setup.thread.showLanguage("fr", for: "a1")
        setup.thread.showLanguage("fr", for: "b1")

        setup.thread.noteScreenLeft()

        XCTAssertEqual(setup.thread.translationVisit.offer, .none)
    }

    // MARK: - La suite d'un message

    func test_suite_isTheRunOfOneAuthorAroundTheMessage() {
        let messages = twoSuites()
        XCTAssertEqual(MessageGroupRules.suite(around: "a2", in: messages), ["a1", "a2"])
        XCTAssertEqual(MessageGroupRules.suite(around: "b1", in: messages), ["b1"])
        XCTAssertEqual(MessageGroupRules.suite(around: "parti", in: messages), [])
    }
}
