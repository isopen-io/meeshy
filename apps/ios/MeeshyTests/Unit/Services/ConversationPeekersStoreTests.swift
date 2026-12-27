import XCTest
import Combine
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// #26257 — réception de l'épiage : qui épie quelle conversation, moi exclu, jusqu'à la fin ou l'échéance ; et ce que
/// chaque avatar en reçoit, sans qu'une autre ligne se redessine.
@MainActor
final class ConversationPeekersStoreTests: XCTestCase {

    private final class Clock {
        var now = Date(timeIntervalSince1970: 1_000)
    }

    private func makeSUT(me: String? = "moi", clock: Clock = Clock()) -> ConversationPeekersStore {
        ConversationPeekersStore(events: Empty().eraseToAnyPublisher(), viewerId: { me }, now: { clock.now })
    }

    private func started(_ user: String, _ conversation: String = "c") -> ConversationPeekingEvent {
        .started(ConversationPeekingChange(userId: user, conversationId: conversation))
    }

    private func stopped(_ user: String, _ conversation: String = "c") -> ConversationPeekingEvent {
        .stopped(ConversationPeekingChange(userId: user, conversationId: conversation))
    }

    func test_peekers_areShownWhileTheyPeek_groupsOfAnySizeIncluded() {
        let sut = makeSUT()

        (0..<40).forEach { sut.apply(started("u\($0)")) }
        XCTAssertEqual(sut.users(in: "c").count, 40)

        (0..<40).forEach { sut.apply(stopped("u\($0)")) }
        XCTAssertEqual(sut.usersByConversation, [:])
    }

    func test_myOwnPeek_fromAnotherDevice_isNeverShown() {
        let sut = makeSUT()

        sut.apply(.snapshot(ConversationPeekingSnapshot(conversationId: "c", userIds: ["moi", "nour"])))
        XCTAssertEqual(sut.users(in: "c"), ["nour"])

        sut.apply(started("moi", "d"))
        XCTAssertNil(sut.usersByConversation["d"])
    }

    func test_enteringTheConversation_replacesTheEyes() {
        let sut = makeSUT()
        sut.apply(started("nour"))

        sut.noteViewing(.arrived(ConversationViewingChange(userId: "nour", conversationId: "c")))

        XCTAssertEqual(sut.users(in: "c"), [])
    }

    func test_silentPeek_expires_andARenewalKeepsIt() {
        let clock = Clock()
        let sut = makeSUT(clock: clock)
        sut.apply(started("nour"))

        clock.now += ConversationPeekingTiming.clientExpiry - 1
        sut.apply(started("nour"))
        clock.now += ConversationPeekingTiming.clientExpiry - 1
        sut.expireSilent()
        XCTAssertEqual(sut.users(in: "c"), ["nour"], "un renouvellement repousse l'échéance")

        clock.now += 1
        sut.expireSilent()
        XCTAssertEqual(sut.users(in: "c"), [])
    }

    func test_clear_forgetsEveryone() {
        let sut = makeSUT()
        sut.apply(started("nour"))
        sut.apply(started("lin", "d"))

        sut.clear()

        XCTAssertEqual(sut.usersByConversation, [:])
    }

    // MARK: - Le journal de la session (#26295)

    func test_journal_followsWhoIsShown_neverMe() {
        let clock = Clock()
        let sut = makeSUT(clock: clock)

        sut.apply(started("nour"))
        sut.apply(started("moi"))
        clock.now += 10
        sut.apply(started("nour"))
        clock.now += 10
        sut.apply(stopped("nour"))

        let sessions = sut.journal.sessions(in: "c")
        XCTAssertEqual(sessions.map(\.userId), ["nour"], "un renouvellement ne crée rien, je n'y suis pas")
        XCTAssertEqual(sessions.map(\.startedAt), [Date(timeIntervalSince1970: 1_000)])
        XCTAssertEqual(sessions.map(\.endedAt), [clock.now])
    }

    func test_journal_realArrival_closesThePeek() {
        let sut = makeSUT()
        sut.apply(started("nour"))

        sut.noteViewing(.arrived(ConversationViewingChange(userId: "nour", conversationId: "c")))

        XCTAssertEqual(sut.journal.sessions(in: "c").map(\.isOngoing), [false])
    }

    func test_journal_silence_closesAtTheDeadline_evenWhenTheAppWakesLater() {
        let clock = Clock()
        let sut = makeSUT(clock: clock)
        sut.apply(started("nour"))

        clock.now += 3_600
        sut.expireSilent()

        XCTAssertEqual(sut.journal.sessions(in: "c").map(\.endedAt),
                       [Date(timeIntervalSince1970: 1_000 + ConversationPeekingTiming.clientExpiry)])
    }

    func test_linkLost_hidesTheEyes_keepsTheJournal_andResumesTheSamePeek() {
        let clock = Clock()
        let sut = makeSUT(clock: clock)
        sut.apply(started("nour"))

        clock.now += 5
        sut.noteLinkLost()
        XCTAssertEqual(sut.users(in: "c"), [])
        XCTAssertEqual(sut.journal.sessions(in: "c").map(\.endedAt), [clock.now])

        clock.now += 5
        sut.noteViewing(.sessionStarted)
        sut.apply(.snapshot(ConversationPeekingSnapshot(conversationId: "c", userIds: ["nour"])))
        XCTAssertEqual(sut.journal.sessions(in: "c").map(\.isOngoing), [true])
    }

    func test_newSocketSession_withoutAnnouncedCut_resumesToo() {
        let clock = Clock()
        let sut = makeSUT(clock: clock)
        sut.apply(started("nour"))

        sut.noteViewing(.sessionStarted)
        clock.now += 2
        sut.apply(started("nour"))

        XCTAssertEqual(sut.journal.sessions(in: "c").map(\.isOngoing), [true])
    }

    func test_clear_erasesTheJournal_evenWhenNobodyPeeksAnymore() {
        let sut = makeSUT()
        sut.apply(started("nour"))
        sut.apply(stopped("nour"))

        sut.clear()

        XCTAssertEqual(sut.journal, ConversationPeekJournal())
    }

    func test_anotherAccount_neverReadsThePreviousJournal() {
        var me = "moi"
        let sut = ConversationPeekersStore(events: Empty().eraseToAnyPublisher(), viewerId: { me }, now: { Date() })
        sut.apply(started("nour"))
        sut.apply(stopped("nour"))

        me = "autre"
        sut.apply(started("lin", "d"))

        XCTAssertEqual(sut.journal.conversationIds, ["d"])
    }

    // MARK: - Ce que lisent la modale et l'en-tête

    func test_readings_followOneConversation_peekersInOrderOfArrival() {
        let clock = Clock()
        let sut = makeSUT(clock: clock)
        var received: [[String]] = []
        let watch = sut.readings(of: "c").sink { received.append($0.peekers) }
        defer { watch.cancel() }

        sut.apply(started("zoe"))
        clock.now += 1
        sut.apply(started("awa"))
        sut.apply(started("lin", "d"))

        XCTAssertEqual(received.first, [])
        XCTAssertEqual(received.last, ["zoe", "awa"])
        XCTAssertEqual(sut.reading(of: "c").peekers, ["zoe", "awa"])
    }

    func test_headerLine_namesOneOrTwo_thenCounts() {
        XCTAssertNil(ConversationPeekWording.headerLine(names: []))
        XCTAssertEqual(ConversationPeekWording.headerLine(names: ["Awa"]), ConversationPeekWording.one(named: "Awa"))
        XCTAssertEqual(ConversationPeekWording.headerLine(names: [nil]), ConversationPeekWording.someone)

        let two = ConversationPeekWording.headerLine(names: ["Awa", "Kofi"]) ?? ""
        XCTAssertTrue(two.contains("Awa") && two.contains("Kofi"))

        let unknown = ConversationPeekWording.headerLine(names: ["Awa", nil]) ?? ""
        XCTAssertFalse(unknown.isEmpty || unknown.contains("Awa") || unknown.contains("conversation.peek"))
        XCTAssertNotEqual(ConversationPeekWording.headerLine(names: ["a", "b", "c", "d"]), unknown)
    }

    func test_renewal_republishesNothing() {
        let sut = makeSUT()
        var published = 0
        let watch = sut.$usersByConversation.dropFirst().sink { _ in published += 1 }
        defer { watch.cancel() }

        sut.apply(started("nour"))
        sut.apply(started("nour"))

        XCTAssertEqual(published, 1)
    }

    // MARK: - Ce que reçoit UN avatar

    func test_avatarStream_onlySpeaksOfItsOwnConversation() {
        let peekers = CurrentValueSubject<[String: Set<String>], Never>([:])
        var received: [String?] = []
        let watch = ConversationPeekersStore.peek(on: "c", in: peekers.eraseToAnyPublisher(), name: { $0 })
            .sink { received.append($0?.spoken) }
        defer { watch.cancel() }

        peekers.send(["d": ["lin"]])
        peekers.send(["c": ["nour"], "d": ["lin"]])
        peekers.send(["c": ["nour"]])
        peekers.send([:])

        XCTAssertEqual(received, [nil, ConversationPeekWording.one(named: "nour"), nil],
                       "l'épiage d'une autre conversation ne réveille pas cet avatar")
    }

    func test_wording_namesOnePerson_andCountsSeveral() {
        XCTAssertNil(ConversationPeekWording.peek(by: [], name: { $0 }))
        XCTAssertEqual(ConversationPeekWording.peek(by: ["n"], name: { _ in "Nour" })?.spoken, ConversationPeekWording.one(named: "Nour"))
        XCTAssertTrue(ConversationPeekWording.one(named: "Nour").contains("Nour"))
        XCTAssertEqual(ConversationPeekWording.peek(by: ["n"], name: { _ in nil })?.spoken, ConversationPeekWording.someone)
        XCTAssertEqual(ConversationPeekWording.peek(by: ["a", "b", "c"], name: { $0 })?.spoken, ConversationPeekWording.many(3))
        XCTAssertNotEqual(ConversationPeekWording.someone, "conversation.peek.a11y.someone", "la clé vit au catalogue")
        XCTAssertFalse(ConversationPeekWording.many(3).contains("conversation.peek"), "la clé vit au catalogue")
    }

    func test_rowValue_saysThePeekAndTheListening_together() {
        XCTAssertEqual(ConversationRowListeningSpeech.value(peek: nil, listening: nil), "")
        XCTAssertEqual(ConversationRowListeningSpeech.value(peek: "Nour épie la conversation", listening: "En ce moment : fado"),
                       "Nour épie la conversation, En ce moment : fado")
    }

    // MARK: - Les surfaces

    /// Chaque endroit qui LISTE des conversations avec un avatar ou une icône pose 👀 : une surface qui l'oublie dirait
    /// « personne n'épie » pendant que la liste dit le contraire.
    func test_everySurfaceListingConversations_showsThePeek() throws {
        let repo = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let surfaces: [(path: String, sites: Int)] = [
            ("apps/ios/Meeshy/Features/Main/Views/ConversationRowAvatar.swift", 1),
            ("apps/ios/Meeshy/Features/Main/Views/ConversationPeekDoors.swift", 1),
            ("apps/ios/Meeshy/Features/Main/Views/ConversationPeekersSheet.swift", 1),
            ("apps/ios/Meeshy/Features/Main/Views/ConversationListHelpers.swift", 1),
            ("apps/ios/Meeshy/Features/Main/Components/MessageSearchResultRow.swift", 1),
            ("apps/ios/Meeshy/Features/Share/ShareRecipientRow.swift", 2),
            ("apps/ios/Meeshy/Features/Main/Views/ConversationListView+ShareLinkPicker.swift", 1),
            ("apps/ios/Meeshy/Features/Main/Views/WidgetPreviewView.swift", 1),
            ("packages/MeeshySDK/Sources/MeeshyUI/Profile/UserProfileSheet+ConversationsTab.swift", 1),
            ("packages/MeeshySDK/Sources/MeeshyUI/Community/CommunityDetailScreen.swift", 1),
            ("packages/MeeshySDK/Sources/MeeshyUI/Community/CommunityAddChannelScreen.swift", 1),
        ]
        for surface in surfaces {
            let source = AppSourceGuard.stripComments(try String(contentsOf: repo.appendingPathComponent(surface.path), encoding: .utf8))
            XCTAssertEqual(source.components(separatedBy: "ConversationPeekOverlay(").count - 1, surface.sites, surface.path)
        }
        let app = AppSourceGuard.stripComments(try String(
            contentsOf: repo.appendingPathComponent("apps/ios/Meeshy/MeeshyApp.swift"), encoding: .utf8))
        XCTAssertTrue(app.contains(".environment(\\.conversationPeekSource, PresenceManager.shared.peekers.source)"))
    }
}
