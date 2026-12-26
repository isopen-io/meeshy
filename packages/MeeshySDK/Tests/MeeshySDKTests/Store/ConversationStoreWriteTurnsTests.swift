import XCTest
@testable import MeeshySDK

/// LE MÊME RÉGLAGE BASCULÉ DEUX FOIS VITE (#26428) : les écritures partent l'une après l'autre, la passerelle finit sur
/// le dernier choix, et la réponse d'un geste dépassé ne remontre rien.
final class ConversationStoreWriteTurnsTests: XCTestCase {

    /// Une passerelle qui ne répond que quand le témoin le dit.
    private actor GatedWriter: ConversationPreferenceWriting {
        private(set) var asked: [String?] = []
        private var answers: [CheckedContinuation<APIConversationPreferences, any Error>] = []

        func updateConversationPreferences(
            conversationId: String, request: UpdateConversationPreferencesRequest
        ) async throws -> APIConversationPreferences {
            asked.append(request.translationDisplay)
            return try await withCheckedThrowingContinuation { answers.append($0) }
        }

        func reorderConversations(_ updates: [(convId: String, orderInCategory: Int)]) async throws {}

        func accept(version: Int, display: String?) {
            answers.removeFirst().resume(returning: APIConversationPreferences(version: version, translationDisplay: display))
        }

        func acceptLatest(version: Int, display: String?) {
            answers.removeLast().resume(returning: APIConversationPreferences(version: version, translationDisplay: display))
        }

        func refuse() {
            answers.removeFirst().resume(throwing: MeeshyError.server(statusCode: 403, message: "refusé"))
        }

        /// Ce que `APIClient` lève vraiment sur un 403.
        func forbid() {
            answers.removeFirst().resume(throwing: MeeshyError.forbidden(reason: "refusé", body: nil))
        }

        func loseConnection() {
            answers.removeFirst().resume(throwing: URLError(.timedOut))
        }
    }

    private struct Setup {
        let store: ConversationStore
        let writer: GatedWriter
        let outbox: ConversationStateOutbox
    }

    private func makeSetup(display: String? = nil) async -> Setup {
        let path = FileManager.default.temporaryDirectory.appendingPathComponent("turns-outbox-\(UUID().uuidString).db").path
        let writer = GatedWriter()
        let outbox = ConversationStateOutbox(dbPath: path)
        let store = ConversationStore(
            preferenceService: writer, conversationService: MockLifecycleWriter(), outbox: outbox,
            translationDisplays: TranslationDisplayStore(suiteName: "meeshy.tests.turns.\(UUID().uuidString)")
        )
        await store.hydrate(conversation(display: display))
        return Setup(store: store, writer: writer, outbox: outbox)
    }

    private func conversation(display: String?) -> MeeshyConversation {
        let date = Date(timeIntervalSince1970: 1_700_000_000)
        return MeeshyConversation(
            id: "conv-1", identifier: "conv-1", type: .group, lastMessageAt: date, createdAt: date, updatedAt: date,
            userState: ConversationUserState(translationDisplay: display, version: 5)
        )
    }

    private func choose(_ display: String, in setup: Setup) -> Task<Bool, Never> {
        let store = setup.store
        return Task {
            do {
                try await store.apply(.setTranslationDisplay(display), for: "conv-1")
                return true
            } catch {
                return false
            }
        }
    }

    private func shown(_ setup: Setup) async -> String? {
        await setup.store.conversation(id: "conv-1")?.userState.translationDisplay
    }

    private func wait(_ what: String, until condition: () async -> Bool) async {
        for _ in 0..<400 {
            if await condition() { return }
            try? await Task.sleep(nanoseconds: 5_000_000)
        }
        XCTFail("jamais arrivé : \(what)")
    }

    func test_secondChoice_showsAtOnce_andLeavesOnlyAfterTheFirstIsAnswered() async {
        let setup = await makeSetup()
        let first = choose("translated", in: setup)
        await wait("le premier envoi") { await setup.writer.asked.count == 1 }

        let second = choose("original", in: setup)
        await wait("le second choix à l’écran") { await self.shown(setup) == "original" }
        try? await Task.sleep(nanoseconds: 50_000_000)
        let whileFirstIsOut = await setup.writer.asked
        XCTAssertEqual(whileFirstIsOut, ["translated"])

        await setup.writer.accept(version: 6, display: "translated")
        await wait("le second envoi") { await setup.writer.asked.count == 2 }
        let afterLateAnswer = await shown(setup)
        XCTAssertEqual(afterLateAnswer, "original")
        await setup.writer.accept(version: 7, display: "original")

        let outcomes = await [first.value, second.value]
        XCTAssertEqual(outcomes, [true, true])
        let asked = await setup.writer.asked
        XCTAssertEqual(asked, ["translated", "original"])
        let final = await shown(setup)
        XCTAssertEqual(final, "original")
        let pending = await setup.outbox.pendingCount(for: "conv-1")
        XCTAssertEqual(pending, 0)
    }

    /// Un changement fait ailleurs pendant l'envoi fait sauter la version : la ligne relue porte encore le premier choix.
    func test_lateAnswerCarryingAJumpedVersion_doesNotBringTheFirstChoiceBack() async {
        let setup = await makeSetup()
        let first = choose("translated", in: setup)
        await wait("le premier envoi") { await setup.writer.asked.count == 1 }
        let second = choose("original", in: setup)
        await wait("le second choix à l’écran") { await self.shown(setup) == "original" }

        await setup.writer.accept(version: 40, display: "translated")
        await wait("le second envoi") { await setup.writer.asked.count == 2 }

        let afterLateAnswer = await shown(setup)
        XCTAssertEqual(afterLateAnswer, "original")
        await setup.writer.accept(version: 41, display: "original")
        _ = await (first.value, second.value)
    }

    func test_choiceReplacedWhileItWaits_neverLeaves() async {
        let setup = await makeSetup()
        let first = choose("translated", in: setup)
        await wait("le premier envoi") { await setup.writer.asked.count == 1 }
        let second = choose("original", in: setup)
        await wait("le second choix à l’écran") { await self.shown(setup) == "original" }
        let third = choose("inherit", in: setup)
        await wait("le troisième choix à l’écran") { await self.shown(setup) == "inherit" }

        await setup.writer.accept(version: 6, display: "translated")
        await wait("le dernier envoi") { await setup.writer.asked.count == 2 }
        await setup.writer.accept(version: 7, display: "inherit")

        _ = await (first.value, second.value, third.value)
        let asked = await setup.writer.asked
        XCTAssertEqual(asked, ["translated", "inherit"])
    }

    func test_firstRefused_leavesTheSecondOnScreen_andRefusesNobody() async {
        let setup = await makeSetup()
        let first = choose("translated", in: setup)
        await wait("le premier envoi") { await setup.writer.asked.count == 1 }
        let second = choose("inherit", in: setup)
        await wait("le second choix à l’écran") { await self.shown(setup) == "inherit" }

        await setup.writer.refuse()
        await wait("le second envoi") { await setup.writer.asked.count == 2 }
        let afterRefusal = await shown(setup)
        XCTAssertEqual(afterRefusal, "inherit")
        await setup.writer.accept(version: 6, display: "inherit")

        let outcomes = await [first.value, second.value]
        XCTAssertEqual(outcomes, [true, true])
    }

    func test_bothRefused_returnsToWhatWasThereBeforeTheFirst() async {
        let setup = await makeSetup(display: "original")
        let first = choose("translated", in: setup)
        await wait("le premier envoi") { await setup.writer.asked.count == 1 }
        let second = choose("inherit", in: setup)
        await wait("le second choix à l’écran") { await self.shown(setup) == "inherit" }

        await setup.writer.refuse()
        await wait("le second envoi") { await setup.writer.asked.count == 2 }
        await setup.writer.refuse()

        let outcomes = await [first.value, second.value]
        XCTAssertEqual(outcomes, [true, false])
        let final = await shown(setup)
        XCTAssertEqual(final, "original")
    }

    func test_firstKeptThenSecondRefused_returnsToTheFirst() async {
        let setup = await makeSetup(display: "original")
        let first = choose("translated", in: setup)
        await wait("le premier envoi") { await setup.writer.asked.count == 1 }
        let second = choose("inherit", in: setup)
        await wait("le second choix à l’écran") { await self.shown(setup) == "inherit" }

        await setup.writer.accept(version: 6, display: "translated")
        await wait("le second envoi") { await setup.writer.asked.count == 2 }
        await setup.writer.refuse()

        _ = await (first.value, second.value)
        let final = await shown(setup)
        XCTAssertEqual(final, "translated")
    }

    func test_accessRefused_comesBack_andIsNotRetriedForever() async {
        let setup = await makeSetup(display: "original")
        let only = choose("translated", in: setup)
        await wait("l’envoi") { await setup.writer.asked.count == 1 }
        await setup.writer.forbid()

        let isKept = await only.value
        XCTAssertFalse(isKept)
        let final = await shown(setup)
        XCTAssertEqual(final, "original")
        let pending = await setup.outbox.pendingCount(for: "conv-1")
        XCTAssertEqual(pending, 0)
    }

    // MARK: - Le retour du réseau, qui vide la file sans attendre son tour

    /// Le premier envoi traîne sur une connexion morte ; la file porte le second choix au retour du réseau. Le renvoyer
    /// quand le premier expire enfin écraserait un choix fait entre-temps sur un autre appareil.
    func test_choiceAlreadyCarriedByTheQueue_isNotSentAgain() async {
        let setup = await makeSetup()
        let first = choose("translated", in: setup)
        await wait("le premier envoi") { await setup.writer.asked.count == 1 }
        _ = choose("original", in: setup)
        await wait("le second choix en file") { await setup.outbox.allPending().map(\.mutation) == [.setTranslationDisplay("original")] }

        let store = setup.store
        let flush = Task { await store.flushOutbox() }
        await wait("l’envoi de la file") { await setup.writer.asked.count == 2 }
        await setup.writer.acceptLatest(version: 6, display: "original")
        await flush.value
        await setup.writer.loseConnection()
        _ = await first.value
        try? await Task.sleep(nanoseconds: 100_000_000)

        let asked = await setup.writer.asked
        XCTAssertEqual(asked, ["translated", "original"])
        let final = await shown(setup)
        XCTAssertEqual(final, "original")
        let pending = await setup.outbox.pendingCount(for: "conv-1")
        XCTAssertEqual(pending, 0)
    }

    /// La réponse de la file à l'ancien choix ne remontre pas ce choix par-dessus celui qu'on vient de faire.
    func test_queueAnswer_doesNotCoverAChoiceMadeMeanwhile() async {
        let setup = await makeSetup()
        let first = choose("translated", in: setup)
        await wait("le premier envoi") { await setup.writer.asked.count == 1 }
        await setup.writer.loseConnection()
        _ = await first.value

        let store = setup.store
        let flush = Task { await store.flushOutbox() }
        await wait("l’envoi de la file") { await setup.writer.asked.count == 2 }
        let second = choose("original", in: setup)
        await wait("le second envoi") { await setup.writer.asked.count == 3 }
        await setup.writer.accept(version: 40, display: "translated")
        await flush.value

        let afterQueueAnswer = await shown(setup)
        XCTAssertEqual(afterQueueAnswer, "original")
        await setup.writer.accept(version: 41, display: "original")
        _ = await second.value
        let pending = await setup.outbox.pendingCount(for: "conv-1")
        XCTAssertEqual(pending, 0)
    }

    // MARK: - La déconnexion au milieu d'un envoi

    /// La même conversation, ouverte par le compte suivant : son geste part aussitôt, et l'envoi du compte d'avant ne lui
    /// laisse ni sa réponse, ni sa version, ni l'état où revenir.
    func test_nextAccount_neitherWaitsForThePreviousOne_norReceivesItsAnswer() async {
        let setup = await makeSetup()
        let previous = choose("translated", in: setup)
        await wait("l’envoi du compte d’avant") { await setup.writer.asked.count == 1 }
        await setup.store.reset()
        await setup.store.hydrate(conversation(display: "original"))

        let next = choose("inherit", in: setup)
        await wait("l’envoi du compte suivant") { await setup.writer.asked.count == 2 }
        await setup.writer.accept(version: 40, display: "translated")
        _ = await previous.value

        let state = await setup.store.conversation(id: "conv-1")?.userState
        XCTAssertEqual(state?.translationDisplay, "inherit")
        XCTAssertEqual(state?.version, 6)

        await setup.writer.refuse()
        let isKept = await next.value
        XCTAssertFalse(isKept)
        let final = await shown(setup)
        XCTAssertEqual(final, "original")
    }

    /// Les autres préférences suivent la même règle, chacune sur son champ : épingler n'attend pas la traduction.
    func test_anotherSetting_doesNotWaitForThisOne() async throws {
        let setup = await makeSetup()
        let first = choose("translated", in: setup)
        await wait("le premier envoi") { await setup.writer.asked.count == 1 }

        let store = setup.store
        let pin = Task { try await store.apply(.setPinned(true), for: "conv-1") }
        await wait("l’épingle partie") { await setup.writer.asked.count == 2 }
        await setup.writer.acceptLatest(version: 6, display: nil)
        try await pin.value

        let state = await setup.store.conversation(id: "conv-1")?.userState
        XCTAssertEqual(state?.isPinned, true)
        XCTAssertEqual(state?.translationDisplay, "translated")
        await setup.writer.accept(version: 7, display: "translated")
        _ = await first.value
    }
}
