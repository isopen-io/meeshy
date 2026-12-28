import XCTest
import Combine
import MeeshySDK
@testable import Meeshy

/// #26257 — émission de l'épiage : l'aperçu qui montre le contenu d'une conversation s'annonce tant qu'il reste, la
/// bannière tirée aussi, et le premier acte qui compte la change en présence.
@MainActor
final class ConversationPeekReporterTests: XCTestCase {

    private final class SpySocket: ConversationPeekingEmitting, ConversationViewingEmitting {
        enum Call: Equatable {
            case peek(String)
            case unpeek(String)
            case view(String)
            case unview(String)
            case activity(String)
        }
        private(set) var calls: [Call] = []

        func emitPeekingStart(conversationId: String) { calls.append(.peek(conversationId)) }
        func emitPeekingStop(conversationId: String) { calls.append(.unpeek(conversationId)) }
        func emitViewingStart(conversationId: String) { calls.append(.view(conversationId)) }
        func emitViewingStop(conversationId: String) { calls.append(.unview(conversationId)) }
        func emitViewingActivity(conversationId: String, focus: Bool) { calls.append(.activity(conversationId)) }
    }

    private func makeReporter(
        _ socket: SpySocket, connection: PassthroughSubject<Bool, Never> = PassthroughSubject<Bool, Never>(),
        isForeground: Bool = true, sharesPresence: Bool = true, isBloodThread: @escaping (String) -> Bool = { _ in false }
    ) -> ConversationPeekReporter {
        ConversationPeekReporter(
            emitter: socket, connection: connection.eraseToAnyPublisher(), reconnections: Empty().eraseToAnyPublisher(),
            isForeground: isForeground, sharesPresence: sharesPresence, sharing: Empty().eraseToAnyPublisher(),
            isBloodThread: isBloodThread
        )
    }

    private func makeViewing(_ socket: SpySocket, peeks: ConversationPeekReporting) -> ConversationViewingReporter {
        ConversationViewingReporter(
            emitter: socket, peeks: peeks, connection: Empty().eraseToAnyPublisher(),
            reconnections: Empty().eraseToAnyPublisher(), isForeground: true, sharesPresence: true,
            sharing: Empty().eraseToAnyPublisher(), isBloodThread: { _ in false }, now: Date.init, isBusy: { false }
        )
    }

    // MARK: - L'aperçu d'appui long

    func test_peek_isAnnouncedWhileThePreviewIsShown() {
        let socket = SpySocket()
        let sut = makeReporter(socket)

        sut.peekBegan("a")
        sut.peekEnded("a")

        XCTAssertEqual(socket.calls, [.peek("a"), .unpeek("a")])
    }

    func test_twoPreviewsOfOneConversation_makeOnePeek_endingWithTheLast() {
        let socket = SpySocket()
        let sut = makeReporter(socket)

        sut.peekBegan("a")
        sut.peekBegan("a")
        sut.peekEnded("a")
        XCTAssertEqual(socket.calls, [.peek("a")])

        sut.peekEnded("a")
        XCTAssertEqual(socket.calls, [.peek("a"), .unpeek("a")])
    }

    func test_endingAPeekNeverBegun_orANamelessOne_saysNothing() {
        let socket = SpySocket()
        let sut = makeReporter(socket)

        sut.peekEnded("a")
        sut.peekBegan("")

        XCTAssertEqual(socket.calls, [])
    }

    func test_renewal_repeatsOnlyTheRunningPeeks() {
        let socket = SpySocket()
        let sut = makeReporter(socket)
        sut.peekBegan("a")
        sut.peekBegan("b")
        sut.peekEnded("a")

        sut.renew()

        XCTAssertEqual(socket.calls, [.peek("a"), .peek("b"), .unpeek("a"), .peek("b")])
    }

    func test_background_endsThePeek_andForegroundSaysItAgain() {
        let socket = SpySocket()
        let sut = makeReporter(socket)
        sut.peekBegan("a")

        sut.setForeground(false)
        sut.setForeground(true)

        XCTAssertEqual(socket.calls, [.peek("a"), .unpeek("a"), .peek("a")])
    }

    func test_connection_saysTheRunningPeekAgain() {
        let socket = SpySocket()
        let connection = PassthroughSubject<Bool, Never>()
        let sut = makeReporter(socket, connection: connection)
        sut.peekBegan("a")

        connection.send(true)
        let delivered = expectation(description: "reconnexion")
        DispatchQueue.main.async { delivered.fulfill() }
        wait(for: [delivered], timeout: 2)

        XCTAssertEqual(socket.calls, [.peek("a"), .peek("a")])
    }

    func test_withheldPresence_isNeverAnnounced_exceptInTheThreadOfABlood() {
        let socket = SpySocket()
        let sut = makeReporter(socket, sharesPresence: false, isBloodThread: { $0 == "sang" })

        sut.peekBegan("ami")
        sut.peekBegan("sang")

        XCTAssertEqual(socket.calls, [.peek("sang")])
    }

    func test_withholdingPresence_duringAPeek_withdrawsItAtOnce() {
        let socket = SpySocket()
        let sut = makeReporter(socket)
        sut.peekBegan("a")

        sut.setSharesPresence(false)

        XCTAssertEqual(socket.calls, [.peek("a"), .unpeek("a")])
    }

    // MARK: - Un aperçu à l'écran

    func test_session_saysEachTurnOnce_andNothingForALockedConversation() {
        let socket = SpySocket()
        let session = ConversationPeekSession(reporter: makeReporter(socket), hidesContent: { $0 == "verrou" })

        session.show("a")
        session.show("a")
        session.show("b")
        session.show("verrou")
        session.show(nil)

        XCTAssertEqual(socket.calls, [.peek("a"), .unpeek("a"), .peek("b"), .unpeek("b")])
    }

    func test_session_releasedWithoutClosing_endsItsPeek() async {
        let socket = SpySocket()
        let reporter = makeReporter(socket)
        var session: ConversationPeekSession? = ConversationPeekSession(reporter: reporter, hidesContent: { _ in false })
        session?.show("a")

        session = nil
        for _ in 0..<50 where socket.calls.count < 2 { try? await Task.sleep(for: .milliseconds(20)) }

        XCTAssertNil(session)
        XCTAssertEqual(socket.calls, [.peek("a"), .unpeek("a")])
    }

    // MARK: - La bannière tirée

    func test_pulledBanner_peeks_andIsNeverSaidToBeInside() {
        let socket = SpySocket()
        let sut = makeViewing(socket, peeks: makeReporter(socket))

        sut.conversationOpened("a", as: .peek)
        sut.touched()
        sut.activityOccurred("a")
        XCTAssertTrue(sut.conversationClosed("a"), "la feuille refermée rend sa room")

        XCTAssertEqual(socket.calls, [.peek("a"), .unpeek("a")])
    }

    func test_firstActThatCounts_turnsThePeekIntoPresence_neverBoth() {
        let socket = SpySocket()
        let sut = makeViewing(socket, peeks: makeReporter(socket))
        sut.conversationOpened("a", as: .peek)

        sut.readingStarted("a")
        sut.readingStarted("a")
        _ = sut.conversationClosed("a")

        XCTAssertEqual(socket.calls, [.peek("a"), .unpeek("a"), .view("a"), .unview("a")])
    }

    func test_reallyOpeningAPeekedConversation_endsThePeek() {
        let socket = SpySocket()
        let sut = makeViewing(socket, peeks: makeReporter(socket))
        sut.conversationOpened("a", as: .peek)

        sut.conversationOpened("a")

        XCTAssertEqual(socket.calls, [.peek("a"), .unpeek("a"), .view("a")])
    }

    func test_peekingAConversationAlreadyOpen_staysAPresence() {
        let socket = SpySocket()
        let sut = makeViewing(socket, peeks: makeReporter(socket))
        sut.conversationOpened("a")

        sut.conversationOpened("a", as: .peek)

        XCTAssertFalse(socket.calls.contains(.peek("a")))
        XCTAssertFalse(socket.calls.contains(.unview("a")))
    }

    func test_peekOverAnotherConversation_leavesThatOneOpen() {
        let socket = SpySocket()
        let sut = makeViewing(socket, peeks: makeReporter(socket))
        sut.conversationOpened("dessous")

        sut.conversationOpened("a", as: .peek)
        _ = sut.conversationClosed("a")

        XCTAssertEqual(socket.calls, [.view("dessous"), .peek("a"), .unpeek("a")])
    }

    func test_startingToRead_aConversationNeverOpened_saysNothing() {
        let socket = SpySocket()

        makeViewing(socket, peeks: makeReporter(socket)).readingStarted("a")

        XCTAssertEqual(socket.calls, [])
    }

    // MARK: - Les branchements

    private func code(_ path: String) throws -> String {
        let app = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return AppSourceGuard.stripComments(try String(contentsOf: app.appendingPathComponent(path), encoding: .utf8))
    }

    func test_bothPreviews_reportThePeek() throws {
        XCTAssertTrue(try code("Meeshy/Features/Main/Views/ConversationListView+Overlays.swift")
            .contains("peekedConversationId: chipModeLatched ? nil : conversation.id"), "iPhone")
        XCTAssertTrue(try code("Meeshy/Features/Main/Views/ConversationLongPressPeek.swift")
            .contains("ConversationPeekVisibilityModifier(conversationId: peekedConversationId, isShown: isVisible)"), "iPhone")
        XCTAssertTrue(try code("Meeshy/Features/Main/Views/ConversationListView+Rows.swift")
            .contains("ConversationPeekVisibilityModifier(conversationId: conversation.id)"), "aperçu natif iPad")
    }

    func test_openingFromAPulledBanner_isAPeek_andTheFirstActEndsIt() throws {
        let handler = try code("Meeshy/Features/Main/ViewModels/ConversationSocketHandler.swift")
        XCTAssertTrue(handler.contains("conversationOpened(conversationId, as: consumes ? .read : .peek)"))
        XCTAssertTrue(handler.contains("ConversationViewingReporter.shared.readingStarted(conversationId)"))
    }

    func test_foregroundTurns_reachThePeekReporter() throws {
        let lifecycle = try code("Meeshy/MeeshyApp+Lifecycle.swift")
        XCTAssertTrue(lifecycle.contains("ConversationPeekReporter.shared.setForeground(true)"))
        XCTAssertTrue(lifecycle.contains("ConversationPeekReporter.shared.setForeground(false)"))
    }
}
