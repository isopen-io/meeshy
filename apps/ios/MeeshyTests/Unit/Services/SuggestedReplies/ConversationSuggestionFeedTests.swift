import Combine
import GRDB
import XCTest
@testable import Meeshy
import MeeshySDK

/// #22908 — le fil de la conversation, relu pour les réponses suggérées : la frappe les cache à l'instant, le
/// défilement aussi, ma propre réponse les retire, et le départ de l'écran les jette. Le moteur est absent : le
/// plancher se pose tout de suite, ce qui rend chaque verdict synchrone sauf ceux qui attendent le fil.
@MainActor
final class ConversationSuggestionFeedTests: XCTestCase {

    private let conversationId = "64f0c0ffee0000000000c0de"
    private let readerId = "64f0c0ffee0000000000b002"
    private let peerId = "64f0c0ffee0000000000b001"

    private var invitationFloor: [SuggestedReply] {
        SuggestedReplyPlanLaw.floorReplies(for: .invitation, language: "fr")
    }

    private func makeViewModel() -> ConversationViewModel {
        let auth = MockAuthManager()
        auth.simulateLoggedIn(user: MeeshyUser(id: readerId, username: "lecteur", displayName: "Lecteur", systemLanguage: "fr"))
        let pool = try! DatabaseQueue()
        try! MessageDatabaseMigrations.runAll(on: pool)
        let viewModel = ConversationViewModel(
            conversationId: conversationId,
            authManager: auth,
            messageService: MockMessageService(),
            conversationService: MockConversationService(),
            reactionService: MockReactionService(),
            reportService: MockReportService(),
            messageSocket: MockMessageSocket(),
            dependencies: ConversationDependencies(
                persistence: MessagePersistenceActor(dbWriter: pool),
                encryptedEra: ConversationEncryptedEra(memory: EndToEndRegimeMemory(defaults: nil)),
                interfaceLanguages: PinnedInterfaceLanguage("fr")
            )
        )
        viewModel.translationRequests = .isolated()
        viewModel.currentConversation = MeeshyConversation(id: conversationId, identifier: conversationId)
        return viewModel
    }

    private func message(_ id: String, from sender: String, _ content: String) -> MeeshyMessage {
        MeeshyMessage(id: id, conversationId: conversationId, senderId: sender, content: content, originalLanguage: "fr",
                isMe: sender == readerId)
    }

    private func makeSUT() -> (feed: ConversationSuggestionFeed, viewModel: ConversationViewModel, composer: ConversationComposerTextModel) {
        let engine = MockSuggestedReplyEngine()
        engine.isAvailableResult = false
        let feed = ConversationSuggestionFeed(
            coordinator: SuggestedRepliesCoordinator(engine: engine),
            blurWitness: BlurRevealWitness()
        )
        let viewModel = makeViewModel()
        viewModel.messages = [message("64f0c0ffee0000000000a001", from: peerId, "Tu viens ce soir ?")]
        return (feed, viewModel, ConversationComposerTextModel())
    }

    private func waitForReplies(
        _ expected: [SuggestedReply],
        on feed: ConversationSuggestionFeed,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        guard feed.coordinator.replies != expected else { return }
        let reached = expectation(description: "réponses \(expected.map(\.text))")
        reached.assertForOverFulfill = false
        let token = feed.coordinator.$replies.filter { $0 == expected }.sink { _ in reached.fulfill() }
        wait(for: [reached], timeout: 3)
        token.cancel()
        XCTAssertEqual(feed.coordinator.replies, expected, file: file, line: line)
    }

    func test_attach_incomingInvitation_showsTheFloorAtOnce() {
        let (feed, viewModel, composer) = makeSUT()

        feed.attach(to: viewModel, composer: composer, anchorDisplayed: true)

        XCTAssertEqual(feed.coordinator.replies, invitationFloor)
        feed.detach()
    }

    func test_attach_anchorScrolledAway_showsNothing() {
        let (feed, viewModel, composer) = makeSUT()

        feed.attach(to: viewModel, composer: composer, anchorDisplayed: false)

        XCTAssertEqual(feed.coordinator.replies, [])
        feed.detach()
    }

    func test_setAnchorDisplayed_backAtTheBottom_showsTheList() {
        let (feed, viewModel, composer) = makeSUT()
        feed.attach(to: viewModel, composer: composer, anchorDisplayed: false)

        feed.setAnchorDisplayed(true)

        XCTAssertEqual(feed.coordinator.replies, invitationFloor)
        feed.detach()
    }

    func test_composerFills_hidesTheListAtOnce_andClearingBringsItBack() {
        let (feed, viewModel, composer) = makeSUT()
        feed.attach(to: viewModel, composer: composer, anchorDisplayed: true)

        composer.text = "Oui"
        XCTAssertEqual(feed.coordinator.replies, [])

        composer.text = ""
        XCTAssertEqual(feed.coordinator.replies, invitationFloor)
        feed.detach()
    }

    func test_attach_composerAlreadyHoldsADraft_showsNothing() {
        let (feed, viewModel, composer) = makeSUT()
        composer.text = "Je pensais"

        feed.attach(to: viewModel, composer: composer, anchorDisplayed: true)

        XCTAssertEqual(feed.coordinator.replies, [])
        feed.detach()
    }

    func test_myReplyArrives_listGoes() {
        let (feed, viewModel, composer) = makeSUT()
        feed.attach(to: viewModel, composer: composer, anchorDisplayed: true)

        viewModel.messages.append(message("64f0c0ffee0000000000a002", from: readerId, "J'arrive"))

        waitForReplies([], on: feed)
        feed.detach()
    }

    func test_newIncomingQuestion_replacesTheList() {
        let (feed, viewModel, composer) = makeSUT()
        feed.attach(to: viewModel, composer: composer, anchorDisplayed: true)
        let howAreYou = SuggestedReplyPlanLaw.floorReplies(for: .howAreYou, language: "fr")
        XCTAssertFalse(howAreYou.isEmpty, "précondition : le plancher de « comment ça va » existe en français")

        viewModel.messages.append(message("64f0c0ffee0000000000a003", from: peerId, "Comment ça va ?"))

        waitForReplies(howAreYou, on: feed)
        feed.detach()
    }

    func test_detach_dropsTheList() {
        let (feed, viewModel, composer) = makeSUT()
        feed.attach(to: viewModel, composer: composer, anchorDisplayed: true)

        feed.detach()

        XCTAssertEqual(feed.coordinator.replies, [])
    }

    func test_detach_laterChanges_neverBringTheListBack() {
        let (feed, viewModel, composer) = makeSUT()
        feed.attach(to: viewModel, composer: composer, anchorDisplayed: true)
        feed.detach()

        composer.text = "Oui"
        composer.text = ""
        viewModel.messages.append(message("64f0c0ffee0000000000a003", from: peerId, "Comment ça va ?"))
        feed.setAnchorDisplayed(false)
        feed.setAnchorDisplayed(true)

        let quiet = expectation(description: "rien ne revient")
        quiet.isInverted = true
        let token = feed.coordinator.$replies.dropFirst().filter { !$0.isEmpty }.sink { _ in quiet.fulfill() }
        wait(for: [quiet], timeout: 0.4)
        token.cancel()
        XCTAssertEqual(feed.coordinator.replies, [])
    }
}
