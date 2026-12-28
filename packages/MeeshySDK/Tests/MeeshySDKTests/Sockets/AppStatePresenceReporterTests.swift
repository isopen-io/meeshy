import Foundation
import XCTest
@testable import MeeshySDK

/// La passerelle vue du client : elle note ce qui part, et répond quand le témoin le décide.
private final class RecordingGateway: SocketAckEmitting {
    struct Emission: Equatable {
        let event: String
        let foreground: Bool?
    }

    private(set) var emissions: [Emission] = []
    private(set) var timeouts: [Double] = []
    private var awaiting: [([Any]) -> Void] = []

    var foregrounds: [Bool?] { emissions.map(\.foreground) }

    func sendAck(_ event: String, _ payload: SocketAckPayload, timeout: Double, onAck: @escaping ([Any]) -> Void) {
        emissions.append(Emission(event: event, foreground: (payload as? [String: Bool])?["foreground"]))
        timeouts.append(timeout)
        awaiting.append(onAck)
    }

    func answer(_ emission: Int, _ reply: Any) {
        awaiting[emission]([reply])
    }
}

/// #26647 — `presence:app-state` part avec un accusé. Les charges sont celles que la passerelle écrit sur le fil
/// (`AuthHandler.handleAppState`, et `authenticated` de `dev` puis de `main`), relues comme Socket.IO les remet.
final class AppStatePresenceReporterTests: XCTestCase {

    private let applied = #"{"success":true}"#
    private let notAuthenticated = #"{"success":false,"code":"NOT_AUTHENTICATED"}"#
    private let invalidPayload = #"{"success":false,"code":"INVALID_PAYLOAD"}"#
    private let authenticatedByDev = #"{"success":true,"user":{"id":"000000000000000000000001","language":"fr","isAnonymous":false},"version":"1.1.0","capabilities":["auto-delivery"]}"#
    private let authenticatedByMain = #"{"success":true,"user":{"id":"000000000000000000000001","language":"fr","isAnonymous":false},"version":"1.1.0"}"#
    private let authenticationRefused = #"{"success":false}"#
    private let noAck = "NO ACK"

    override func tearDown() {
        MessageSocketManager.shared.disconnect()
        MessageSocketManager.shared.emitAppForeground(true)
        super.tearDown()
    }

    private func makeSUT() -> (sut: AppStatePresenceReporter, gateway: RecordingGateway) {
        (AppStatePresenceReporter(), RecordingGateway())
    }

    private func wire(_ text: String) throws -> Any {
        try JSONSerialization.jsonObject(with: Data(text.utf8))
    }

    private func settleMainHops() async {
        await MainActor.run {}
        await MainActor.run {}
    }

    // MARK: - Ce qui part

    func test_connected_freshReporter_declaresForegroundAndAwaitsAShortAcknowledgement() throws {
        let (sut, gateway) = makeSUT()

        sut.connected(on: gateway)

        XCTAssertEqual(gateway.emissions, [.init(event: "presence:app-state", foreground: true)])
        let timeout = try XCTUnwrap(gateway.timeouts.first)
        XCTAssertGreaterThan(timeout, 0, "sans échéance, Socket.IO garderait l'accusé en attente pour toujours")
        XCTAssertLessThanOrEqual(timeout, 5)
    }

    func test_declare_onALiveConnection_leavesAtOnceAndIsReplayedOnTheNextSocket() {
        let (sut, former) = makeSUT()
        let current = RecordingGateway()
        sut.connected(on: former)

        sut.declare(false)
        XCTAssertEqual(former.foregrounds, [true, false])

        sut.connected(on: current)

        XCTAssertEqual(current.foregrounds, [false], "une socket fraîche ne sait rien de ce que la précédente a dit")
        XCTAssertEqual(former.foregrounds, [true, false], "la socket remplacée ne reçoit plus rien")
    }

    func test_declare_withoutASocket_keepsTheStateForTheNextConnection() {
        let (sut, gateway) = makeSUT()
        sut.declare(false)

        sut.connected(on: gateway)

        XCTAssertEqual(gateway.foregrounds, [false])
    }

    func test_connected_neverKeepsTheSocketAlive() {
        let sut = AppStatePresenceReporter()
        weak var socket: RecordingGateway?
        do {
            let gateway = RecordingGateway()
            socket = gateway
            sut.connected(on: gateway)
            XCTAssertEqual(gateway.foregrounds, [true])
        }

        XCTAssertNil(socket, "la socket démontée part avec son gestionnaire")
    }

    // MARK: - Accusé `success` : rien de plus

    func test_authenticated_afterAnAppliedAcknowledgement_restatesNothing() throws {
        let (sut, gateway) = makeSUT()
        sut.connected(on: gateway)
        gateway.answer(0, try wire(applied))

        sut.authenticated([try wire(authenticatedByDev)])

        XCTAssertEqual(gateway.foregrounds, [true])
    }

    // MARK: - Accusé `NOT_AUTHENTICATED` : redit une fois authentifié

    func test_authenticated_afterANotAuthenticatedRefusal_restatesTheStateOnce() throws {
        let (sut, gateway) = makeSUT()
        sut.connected(on: gateway)
        gateway.answer(0, try wire(notAuthenticated))
        XCTAssertEqual(gateway.foregrounds, [true], "rien ne repart avant `authenticated`")

        sut.authenticated([try wire(authenticatedByDev)])
        gateway.answer(1, try wire(applied))

        XCTAssertEqual(gateway.emissions, [
            .init(event: "presence:app-state", foreground: true),
            .init(event: "presence:app-state", foreground: true),
        ])
    }

    func test_authenticated_afterRefusals_restatesTheLatestDeclaredState() throws {
        let (sut, gateway) = makeSUT()
        sut.connected(on: gateway)
        gateway.answer(0, try wire(notAuthenticated))
        sut.declare(false)
        gateway.answer(1, try wire(notAuthenticated))

        sut.authenticated([try wire(authenticatedByDev)])

        XCTAssertEqual(gateway.foregrounds, [true, false, false])
    }

    func test_refusal_arrivingAfterAuthenticated_restatesTheStateOnce() throws {
        let (sut, gateway) = makeSUT()
        sut.connected(on: gateway)
        sut.authenticated([try wire(authenticatedByDev)])

        gateway.answer(0, try wire(notAuthenticated))

        XCTAssertEqual(gateway.foregrounds, [true, true])
    }

    // MARK: - Aucune réémission en boucle

    func test_restatement_refusedInItsTurn_isNeverRepeatedOnThatConnection() throws {
        let (sut, gateway) = makeSUT()
        sut.connected(on: gateway)
        gateway.answer(0, try wire(notAuthenticated))
        sut.authenticated([try wire(authenticatedByDev)])

        gateway.answer(1, try wire(notAuthenticated))
        sut.authenticated([try wire(authenticatedByDev)])
        gateway.answer(0, try wire(notAuthenticated))

        XCTAssertEqual(gateway.foregrounds, [true, true])
    }

    func test_refusal_withAnotherCode_restatesNothing() throws {
        let (sut, gateway) = makeSUT()
        sut.connected(on: gateway)
        gateway.answer(0, try wire(invalidPayload))

        sut.authenticated([try wire(authenticatedByDev)])

        XCTAssertEqual(gateway.foregrounds, [true])
    }

    func test_authenticated_thatDoesNotAuthenticate_restatesNothing() throws {
        let (sut, gateway) = makeSUT()
        sut.connected(on: gateway)
        gateway.answer(0, try wire(notAuthenticated))

        sut.authenticated([try wire(authenticationRefused)])
        sut.authenticated([])

        XCTAssertEqual(gateway.foregrounds, [true])
    }

    func test_refusal_ofThePreviousConnection_restatesNothingOnTheNextOne() throws {
        let (sut, former) = makeSUT()
        let current = RecordingGateway()
        sut.connected(on: former)
        sut.connected(on: current)

        former.answer(0, try wire(notAuthenticated))
        sut.authenticated([try wire(authenticatedByDev)])

        XCTAssertEqual(former.foregrounds, [true])
        XCTAssertEqual(current.foregrounds, [true], "seules les deux connexions ont parlé")
    }

    // MARK: - Repli : la passerelle de `main` n'accuse pas

    func test_connected_againstAGatewayThatNeverAcknowledges_restatesNothingAndTheNextConnectionReplays() throws {
        let (sut, gateway) = makeSUT()
        sut.declare(false)
        sut.connected(on: gateway)

        sut.authenticated([try wire(authenticatedByMain)])
        gateway.answer(0, noAck)
        sut.authenticated([try wire(authenticatedByMain)])
        XCTAssertEqual(gateway.foregrounds, [false], "sans accusé, l'état n'est pas redit")

        sut.connected(on: gateway)

        XCTAssertEqual(gateway.foregrounds, [false, false], "la connexion suivante le rejoue")
    }

    // MARK: - Le gestionnaire de socket mène au rapporteur

    private func authenticatedRoute(of manager: MessageSocketManager) throws -> SocketInboundRoute {
        try XCTUnwrap(MessageSocketRoutes.all(for: manager).first { $0.event == .authenticated })
    }

    func test_emitAppForeground_onTheManager_leavesOnTheConnectedSocket() {
        let manager = MessageSocketManager.shared
        let gateway = RecordingGateway()
        manager.appState.connected(on: gateway)

        manager.emitAppForeground(false)

        XCTAssertEqual(gateway.foregrounds, [true, false])
    }

    func test_emitAppForeground_onTheManager_isReplayedAtTheNextConnection() {
        let manager = MessageSocketManager.shared
        let gateway = RecordingGateway()

        manager.emitAppForeground(false)
        manager.appState.connected(on: gateway)

        XCTAssertEqual(gateway.foregrounds, [false])
    }

    func test_authenticatedRoute_ofTheMessageTable_restatesTheRefusedStateOnTheSameSocket() throws {
        let manager = MessageSocketManager.shared
        let gateway = RecordingGateway()
        let route = try authenticatedRoute(of: manager)
        manager.appState.connected(on: gateway)
        gateway.answer(0, try wire(notAuthenticated))

        route.receive([try wire(authenticatedByDev)])

        XCTAssertEqual(gateway.foregrounds, [true, true])
        XCTAssertTrue(manager.marksDeliveredItself, "la même route apprend toujours les capacités servies")
    }

    func test_handleTransportConnected_onTheManager_voidsTheRefusalOfThePreviousConnection() async throws {
        let manager = MessageSocketManager.shared
        let gateway = RecordingGateway()
        let route = try authenticatedRoute(of: manager)
        manager.appState.connected(on: gateway)
        gateway.answer(0, try wire(notAuthenticated))

        manager.handleTransportConnected()
        await settleMainHops()
        route.receive([try wire(authenticatedByDev)])

        XCTAssertEqual(gateway.foregrounds, [true])
    }
}
