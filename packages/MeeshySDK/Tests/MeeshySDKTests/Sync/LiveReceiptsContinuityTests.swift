import MeeshyCore
import XCTest
@testable import MeeshySDK

private struct NotSent: Error {}

/// La lecture suivante du fil part-elle sous `live-receipts`, un accusé étant arrivé depuis ? Elle passe par la porte de
/// production, `window`, et par ce que `MessageService.list` y lit ; elle échoue avant de partir, donc ne change rien à ce
/// qui est retenu, qu'une lecture de ma part.
func assertNextRead(
    of threadId: String, in receipts: LiveReceiptsContinuity, isConditional expected: Bool,
    _ message: String = "", file: StaticString = #filePath, line: UInt = #line
) async {
    receipts.heard(in: threadId, fromMe: true)
    var isAnnounced: Bool?
    _ = try? await receipts.window(of: threadId) {
        try await LiveReceiptsContinuity.announcingIfHeld {
            isAnnounced = ClientCapabilities.announced.contains(.liveReceipts)
            throw NotSent()
        }
    }
    XCTAssertEqual(isAnnounced, expected, message, file: file, line: line)
}

/// #26651 — quand un fil peut se relire sous `live-receipts` : lu en entier pendant la connexion en cours, et rien d'autre.
/// Les quatre premiers cas sont ceux de `LiveReceiptsContinuityTest.kt` (Android).
final class LiveReceiptsContinuityTests: XCTestCase {

    private struct ReadFailed: Error {}

    private let page = MessagesAPIResponse(
        success: true, data: [], pagination: nil, cursorPagination: nil, hasNewer: nil, meta: nil
    )

    private func makeSUT(connected: Bool = true) -> LiveReceiptsContinuity {
        let sut = LiveReceiptsContinuity()
        if connected { sut.connected() }
        return sut
    }

    func test_window_threadNeverRead_isNotConditional() async {
        let sut = makeSUT()

        await assertNextRead(of: "a", in: sut, isConditional: false)
    }

    func test_window_threadReadInFullWhileConnected_isConditionalForThatThreadOnly() async {
        let sut = makeSUT()

        sut.readInFull("a", since: sut.departure(of: "a"))

        await assertNextRead(of: "a", in: sut, isConditional: true)
        await assertNextRead(of: "b", in: sut, isConditional: false)
    }

    func test_connected_again_asksForOneFullReadThenAllowsAgain() async {
        let sut = makeSUT()
        sut.readInFull("a", since: sut.departure(of: "a"))

        sut.connected()
        await assertNextRead(of: "a", in: sut, isConditional: false)

        sut.readInFull("a", since: sut.departure(of: "a"))
        await assertNextRead(of: "a", in: sut, isConditional: true)
    }

    func test_readInFull_launchedBeforeAReconnection_doesNotCountAfterIt() async {
        let sut = makeSUT()
        let asked = sut.departure(of: "a")

        sut.connected()
        sut.readInFull("a", since: asked)

        await assertNextRead(of: "a", in: sut, isConditional: false)
    }

    func test_interrupted_refusesEveryThread_andAReadMadeWithoutTheSocketDoesNotCount() async {
        let sut = makeSUT()
        sut.readInFull("a", since: sut.departure(of: "a"))

        sut.interrupted()
        await assertNextRead(of: "a", in: sut, isConditional: false)

        sut.readInFull("a", since: sut.departure(of: "a"))
        await assertNextRead(of: "a", in: sut, isConditional: false, "sans socket, aucun accusé n'arrive")
    }

    func test_leftForeground_socketSurvives_asksForOneFullReadThenAllowsAgain() async {
        let sut = makeSUT()
        sut.readInFull("a", since: sut.departure(of: "a"))

        sut.leftForeground()
        await assertNextRead(of: "a", in: sut, isConditional: false)

        sut.readInFull("a", since: sut.departure(of: "a"))
        await assertNextRead(of: "a", in: sut, isConditional: true)
    }

    func test_missedReceipts_rereadsThatThreadOnly_andRefusesAReadAlreadyGone() async {
        let sut = makeSUT()
        ["a", "b"].forEach { sut.readInFull($0, since: sut.departure(of: $0)) }
        let asked = sut.departure(of: "a")

        sut.missedReceipts(in: "a")
        sut.readInFull("a", since: asked)

        await assertNextRead(of: "a", in: sut, isConditional: false)
        await assertNextRead(of: "b", in: sut, isConditional: true)
    }

    // MARK: - receiptsMovedSinceFullRead

    /// Rien n'a bougé : l'ETag fort de la lecture entière vaut toujours un 304, la capacité ne coûterait qu'une page de plus.
    func test_receiptsMovedSinceFullRead_nothingHeard_isFalse() {
        let sut = makeSUT()
        sut.readInFull("a", since: sut.departure(of: "a"))

        XCTAssertFalse(sut.receiptsMovedSinceFullRead(of: "a"))
    }

    func test_receiptsMovedSinceFullRead_aReceiptHeardSince_isTrueForThatThreadOnly() {
        for fromMe in [true, false] {
            let sut = makeSUT()
            ["a", "b"].forEach { sut.readInFull($0, since: sut.departure(of: $0)) }

            sut.heard(in: "a", fromMe: fromMe)

            XCTAssertTrue(sut.receiptsMovedSinceFullRead(of: "a"), "fromMe: \(fromMe)")
            XCTAssertFalse(sut.receiptsMovedSinceFullRead(of: "b"), "fromMe: \(fromMe)")
        }
    }

    func test_receiptsMovedSinceFullRead_threadNotReadInFull_isFalse() {
        let sut = makeSUT()

        sut.heard(in: "a", fromMe: false)

        XCTAssertFalse(sut.receiptsMovedSinceFullRead(of: "a"))
    }

    func test_receiptsMovedSinceFullRead_afterACut_isFalse() {
        let sut = makeSUT()
        sut.readInFull("a", since: sut.departure(of: "a"))
        sut.heard(in: "a", fromMe: false)

        sut.interrupted()

        XCTAssertFalse(sut.receiptsMovedSinceFullRead(of: "a"))
    }

    // MARK: - heard

    private func event(_ type: String, members: Int = 1) -> ReadStatusUpdateEvent {
        ReadStatusUpdateEvent(
            conversationId: "a", participantId: "p", userId: "u", type: type, updatedAt: Date(),
            summary: ReadStatusSummary(totalMembers: members, deliveredCount: members, readCount: 0, messageId: "m")
        )
    }

    /// La passerelle rejoue mes réceptions à chaque entrée dans une salle : la lecture de l'ouverture compte quand même.
    func test_heard_myOwnReplayedReception_saysNothingNew() async {
        let sut = makeSUT()
        let asked = sut.departure(of: "a")

        sut.heard(event("received"), by: nil)
        sut.readInFull("a", since: asked)

        XCTAssertFalse(sut.receiptsMovedSinceFullRead(of: "a"))
        await assertNextRead(of: "a", in: sut, isConditional: true)
    }

    /// Ma lecture change la page servie, pas mes coches : la page en route garde sa valeur.
    func test_heard_myOwnReading_movesTheThread_withoutOvertakingTheRead() {
        let sut = makeSUT()
        let asked = sut.departure(of: "a")

        sut.heard(event("read"), by: nil)
        sut.readInFull("a", since: asked)

        XCTAssertTrue(sut.receiptsMovedSinceFullRead(of: "a"))
    }

    /// Quelqu'un a acquitté, et la passerelle n'a pas su compter : l'accusé est perdu, le fil se relit.
    func test_heard_peersReceiptWithoutDenominator_rereadsTheThread() async {
        let sut = makeSUT()
        sut.readInFull("a", since: sut.departure(of: "a"))

        sut.heard(event("read", members: 0), by: .read)

        await assertNextRead(of: "a", in: sut, isConditional: false)
    }

    // MARK: - window

    func test_window_readServed_countsAsAFullRead() async throws {
        let sut = makeSUT()

        _ = try await sut.window(of: "a") { page }

        await assertNextRead(of: "a", in: sut, isConditional: true)
    }

    func test_window_readFailed_countsForNothing() async {
        let sut = makeSUT()

        do {
            _ = try await sut.window(of: "a") { throw ReadFailed() }
            XCTFail("l'échec de la lecture remonte")
        } catch {
            XCTAssertTrue(error is ReadFailed)
        }

        await assertNextRead(of: "a", in: sut, isConditional: false)
    }

    func test_window_socketCutDuringTheRead_countsForNothing() async throws {
        let sut = makeSUT()

        _ = try await sut.window(of: "a") {
            sut.interrupted()
            sut.connected()
            return page
        }

        await assertNextRead(of: "a", in: sut, isConditional: false)
    }

    /// La page est partie avant l'accusé d'un pair et se grave après lui : elle efface la coche, le fil est à relire.
    func test_window_overtakenByAPeersReceipt_countsForNothing() async throws {
        let sut = makeSUT()

        _ = try await sut.window(of: "a") {
            sut.heard(in: "a", fromMe: false)
            return page
        }

        await assertNextRead(of: "a", in: sut, isConditional: false)
    }

    /// Même chose pour un corps entier servi sous la capacité : ses compteurs font autorité, donc peuvent être en retard.
    func test_window_servedInFullUnderTheCapability_overtakenByAPeersReceipt_rereadsTheThread() async throws {
        let sut = makeSUT()
        _ = try await sut.window(of: "a") { page }
        sut.heard(in: "a", fromMe: false)
        let served = try servedPage()

        _ = try await sut.window(of: "a") { served }
        XCTAssertTrue(sut.receiptsMovedSinceFullRead(of: "a"), "sans accusé entre-temps, la capacité tient")

        _ = try await sut.window(of: "a") {
            sut.heard(in: "a", fromMe: false)
            return served
        }
        await assertNextRead(of: "a", in: sut, isConditional: false)
    }

    /// Une page rejouée par un 304 n'écrit aucun compteur : un accusé arrivé pendant elle n'a rien à craindre.
    func test_window_replayedPage_overtakenByAPeersReceipt_keepsTheThread() async throws {
        let sut = makeSUT()
        _ = try await sut.window(of: "a") { page }
        sut.heard(in: "a", fromMe: false)
        let replayed = try servedPage().keepingLocalReceipts()

        _ = try await sut.window(of: "a") {
            sut.heard(in: "a", fromMe: false)
            return replayed
        }

        XCTAssertTrue(sut.receiptsMovedSinceFullRead(of: "a"))
    }

    private func servedPage() throws -> MessagesAPIResponse {
        try APIClient.shared.decoder.decode(MessagesAPIResponse.self, from: Data("""
        {"success":true,"data":[{"id":"00000000000000000000a001","conversationId":"a","senderId":"00000000000000000000b001",
        "content":"Bonjour","createdAt":"2026-12-28T09:00:00.000Z","deliveredCount":1,"readCount":0,"recipientCount":1}],
        "pagination":null,"cursorPagination":null,"hasNewer":null}
        """.utf8))
    }
}

/// La connexion réelle remplit ce contrat : elle tient les accusés de `authenticated` à sa fin.
final class LiveReceiptsSocketTests: XCTestCase {

    private let authenticated: [Any] = [["success": true, "version": "1"] as [String: Any]]
    private let receipts = LiveReceiptsContinuity.shared

    override func tearDown() {
        MessageSocketManager.shared.emitAppForeground(true)
        MessageSocketManager.shared.disconnect()
        super.tearDown()
    }

    private func readInFull() {
        receipts.readInFull("fil", since: receipts.departure(of: "fil"))
    }

    @MainActor func test_socket_holdsTheReceiptsFromItsAuthenticationToItsEnd() async {
        let socket = MessageSocketManager.shared
        let endings: [(String, () -> Void)] = [
            ("transport perdu", { socket.handleTransportLost() }),
            ("déconnexion", { socket.handleTransportDisconnected(retries: false) }),
            ("nouvelle connexion", { socket.handleTransportConnected() }),
            ("arrière-plan, socket fermée", { socket.disconnect() }),
            ("arrière-plan, socket gardée", { socket.emitAppForeground(false) }),
        ]
        for (name, end) in endings {
            socket.capabilityRoutes.forEach { $0.receive(authenticated) }
            readInFull()
            await assertNextRead(of: "fil", in: receipts, isConditional: true, name)
            end()
            await assertNextRead(of: "fil", in: receipts, isConditional: false, name)
        }
    }

    /// Le transport est ouvert, les salles ne sont pas rejointes : un accusé peut encore se perdre.
    @MainActor func test_socket_connectedButNotAuthenticated_holdsNothing() async {
        let socket = MessageSocketManager.shared
        socket.handleTransportConnected()
        readInFull()
        await assertNextRead(of: "fil", in: receipts, isConditional: false)

        socket.capabilityRoutes.forEach { $0.receive([["success": false] as [String: Any]]) }
        readInFull()
        await assertNextRead(of: "fil", in: receipts, isConditional: false, "une authentification refusée ne tient rien")
    }

    /// Le retour au premier plan ne coûte rien de plus : seul le départ compte.
    @MainActor func test_socket_returningToTheForeground_keepsWhatWasRead() async {
        let socket = MessageSocketManager.shared
        socket.capabilityRoutes.forEach { $0.receive(authenticated) }
        readInFull()

        socket.emitAppForeground(true)

        await assertNextRead(of: "fil", in: receipts, isConditional: true)
    }
}
