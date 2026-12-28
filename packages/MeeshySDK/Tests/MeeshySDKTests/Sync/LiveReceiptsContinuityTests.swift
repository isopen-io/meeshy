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

        sut.readInFull("a", epoch: sut.epoch())

        XCTAssertTrue(sut.mayRevalidateConditionally("a"))
        XCTAssertFalse(sut.mayRevalidateConditionally("b"))
    }

    func test_connected_again_asksForOneFullReadThenAllowsAgain() {
        let sut = makeSUT()
        sut.readInFull("a", epoch: sut.epoch())

        sut.connected()
        XCTAssertFalse(sut.mayRevalidateConditionally("a"))

        sut.readInFull("a", epoch: sut.epoch())
        XCTAssertTrue(sut.mayRevalidateConditionally("a"))
    }

    func test_readInFull_launchedBeforeAReconnection_doesNotCountAfterIt() {
        let sut = makeSUT()
        let asked = sut.epoch()

        sut.connected()
        sut.readInFull("a", epoch: asked)

        XCTAssertFalse(sut.mayRevalidateConditionally("a"))
    }

    func test_interrupted_refusesEveryThread_andAReadMadeWithoutTheSocketDoesNotCount() {
        let sut = makeSUT()
        sut.readInFull("a", epoch: sut.epoch())

        sut.interrupted()
        XCTAssertFalse(sut.mayRevalidateConditionally("a"))

        sut.readInFull("a", epoch: sut.epoch())
        XCTAssertFalse(sut.mayRevalidateConditionally("a"), "sans socket, aucun accusé n'arrive")
    }

    func test_leftForeground_socketSurvives_asksForOneFullReadThenAllowsAgain() {
        let sut = makeSUT()
        sut.readInFull("a", epoch: sut.epoch())

        sut.leftForeground()
        XCTAssertFalse(sut.mayRevalidateConditionally("a"))

        sut.readInFull("a", epoch: sut.epoch())
        XCTAssertTrue(sut.mayRevalidateConditionally("a"))
    }

    func test_missedReceipts_rereadsThatThreadOnly_andRefusesAReadAlreadyGone() {
        let sut = makeSUT()
        ["a", "b"].forEach { sut.readInFull($0, epoch: sut.epoch()) }
        let asked = sut.epoch()

        sut.missedReceipts(in: "a")
        sut.readInFull("a", epoch: asked)

        XCTAssertFalse(sut.mayRevalidateConditionally("a"))
        XCTAssertTrue(sut.mayRevalidateConditionally("b"))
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
        receipts.readInFull("fil", epoch: receipts.epoch())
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
