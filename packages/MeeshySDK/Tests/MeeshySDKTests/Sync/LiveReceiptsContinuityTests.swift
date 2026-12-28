import XCTest
@testable import MeeshySDK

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

    func test_mayRevalidateConditionally_threadNeverRead_isRefused() {
        let sut = makeSUT()

        XCTAssertFalse(sut.mayRevalidateConditionally("a"))
    }

    func test_mayRevalidateConditionally_threadReadInFullWhileConnected_isAllowedForThatThreadOnly() {
        let sut = makeSUT()

        sut.readInFull("a", since: sut.departure(of: "a"))

        XCTAssertTrue(sut.mayRevalidateConditionally("a"))
        XCTAssertFalse(sut.mayRevalidateConditionally("b"))
    }

    func test_connected_again_asksForOneFullReadThenAllowsAgain() {
        let sut = makeSUT()
        sut.readInFull("a", since: sut.departure(of: "a"))

        sut.connected()
        XCTAssertFalse(sut.mayRevalidateConditionally("a"))

        sut.readInFull("a", since: sut.departure(of: "a"))
        XCTAssertTrue(sut.mayRevalidateConditionally("a"))
    }

    func test_readInFull_launchedBeforeAReconnection_doesNotCountAfterIt() {
        let sut = makeSUT()
        let asked = sut.departure(of: "a")

        sut.connected()
        sut.readInFull("a", since: asked)

        XCTAssertFalse(sut.mayRevalidateConditionally("a"))
    }

    func test_interrupted_refusesEveryThread_andAReadMadeWithoutTheSocketDoesNotCount() {
        let sut = makeSUT()
        sut.readInFull("a", since: sut.departure(of: "a"))

        sut.interrupted()
        XCTAssertFalse(sut.mayRevalidateConditionally("a"))

        sut.readInFull("a", since: sut.departure(of: "a"))
        XCTAssertFalse(sut.mayRevalidateConditionally("a"), "sans socket, aucun accusé n'arrive")
    }

    func test_leftForeground_socketSurvives_asksForOneFullReadThenAllowsAgain() {
        let sut = makeSUT()
        sut.readInFull("a", since: sut.departure(of: "a"))

        sut.leftForeground()
        XCTAssertFalse(sut.mayRevalidateConditionally("a"))

        sut.readInFull("a", since: sut.departure(of: "a"))
        XCTAssertTrue(sut.mayRevalidateConditionally("a"))
    }

    func test_missedReceipts_rereadsThatThreadOnly_andRefusesAReadAlreadyGone() {
        let sut = makeSUT()
        ["a", "b"].forEach { sut.readInFull($0, since: sut.departure(of: $0)) }
        let asked = sut.departure(of: "a")

        sut.missedReceipts(in: "a")
        sut.readInFull("a", since: asked)

        XCTAssertFalse(sut.mayRevalidateConditionally("a"))
        XCTAssertTrue(sut.mayRevalidateConditionally("b"))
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
    func test_heard_myOwnReplayedReception_saysNothingNew() {
        let sut = makeSUT()
        let asked = sut.departure(of: "a")

        sut.heard(event("received"), by: nil)
        sut.readInFull("a", since: asked)

        XCTAssertTrue(sut.mayRevalidateConditionally("a"))
        XCTAssertFalse(sut.receiptsMovedSinceFullRead(of: "a"))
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
    func test_heard_peersReceiptWithoutDenominator_rereadsTheThread() {
        let sut = makeSUT()
        sut.readInFull("a", since: sut.departure(of: "a"))

        sut.heard(event("read", members: 0), by: .read)

        XCTAssertFalse(sut.mayRevalidateConditionally("a"))
    }

    // MARK: - window

    func test_window_readServed_countsAsAFullRead() async throws {
        let sut = makeSUT()

        _ = try await sut.window(of: "a") { page }

        XCTAssertTrue(sut.mayRevalidateConditionally("a"))
    }

    func test_window_readFailed_countsForNothing() async {
        let sut = makeSUT()

        do {
            _ = try await sut.window(of: "a") { throw ReadFailed() }
            XCTFail("l'échec de la lecture remonte")
        } catch {
            XCTAssertTrue(error is ReadFailed)
        }

        XCTAssertFalse(sut.mayRevalidateConditionally("a"))
    }

    func test_window_socketCutDuringTheRead_countsForNothing() async throws {
        let sut = makeSUT()

        _ = try await sut.window(of: "a") {
            sut.interrupted()
            sut.connected()
            return page
        }

        XCTAssertFalse(sut.mayRevalidateConditionally("a"))
    }

    /// La page est partie avant l'accusé d'un pair et se grave après lui : elle efface la coche, le fil est à relire.
    func test_window_overtakenByAPeersReceipt_countsForNothing() async throws {
        let sut = makeSUT()

        _ = try await sut.window(of: "a") {
            sut.heard(in: "a", fromMe: false)
            return page
        }

        XCTAssertFalse(sut.mayRevalidateConditionally("a"))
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
        XCTAssertFalse(sut.mayRevalidateConditionally("a"))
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

    func test_socket_holdsTheReceiptsFromItsAuthenticationToItsEnd() {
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
            XCTAssertTrue(receipts.mayRevalidateConditionally("fil"), name)
            end()
            XCTAssertFalse(receipts.mayRevalidateConditionally("fil"), name)
        }
    }

    /// Le transport est ouvert, les salles ne sont pas rejointes : un accusé peut encore se perdre.
    func test_socket_connectedButNotAuthenticated_holdsNothing() {
        let socket = MessageSocketManager.shared
        socket.handleTransportConnected()
        readInFull()
        XCTAssertFalse(receipts.mayRevalidateConditionally("fil"))

        socket.capabilityRoutes.forEach { $0.receive([["success": false] as [String: Any]]) }
        readInFull()
        XCTAssertFalse(receipts.mayRevalidateConditionally("fil"), "une authentification refusée ne tient rien")
    }

    /// Le retour au premier plan ne coûte rien de plus : seul le départ compte.
    func test_socket_returningToTheForeground_keepsWhatWasRead() {
        let socket = MessageSocketManager.shared
        socket.capabilityRoutes.forEach { $0.receive(authenticated) }
        readInFull()

        socket.emitAppForeground(true)

        XCTAssertTrue(receipts.mayRevalidateConditionally("fil"))
    }
}
