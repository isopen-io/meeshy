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

    func test_connected_afterABackgroundDeclaration_replaysTheLastDeclaredState() {
        let (sut, gateway) = makeSUT()
        sut.declare(false, on: gateway)

        sut.connected(on: gateway)

        XCTAssertEqual(gateway.foregrounds, [false, false])
    }

    func test_declare_withoutASocket_keepsTheStateForTheNextConnection() {
        let (sut, gateway) = makeSUT()
        sut.declare(false, on: nil)

        sut.connected(on: gateway)

        XCTAssertEqual(gateway.foregrounds, [false])
    }

    // MARK: - Accusé `success` : rien de plus

    func test_authenticated_afterAnAppliedAcknowledgement_restatesNothing() throws {
        let (sut, gateway) = makeSUT()
        sut.connected(on: gateway)
        gateway.answer(0, try wire(applied))

        sut.authenticated([try wire(authenticatedByDev)], on: gateway)

        XCTAssertEqual(gateway.foregrounds, [true])
    }

    // MARK: - Accusé `NOT_AUTHENTICATED` : redit une fois authentifié

    func test_authenticated_afterANotAuthenticatedRefusal_restatesTheStateOnce() throws {
        let (sut, gateway) = makeSUT()
        sut.connected(on: gateway)
        gateway.answer(0, try wire(notAuthenticated))
        XCTAssertEqual(gateway.foregrounds, [true], "rien ne repart avant `authenticated`")

        sut.authenticated([try wire(authenticatedByDev)], on: gateway)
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
        sut.declare(false, on: gateway)
        gateway.answer(1, try wire(notAuthenticated))

        sut.authenticated([try wire(authenticatedByDev)], on: gateway)

        XCTAssertEqual(gateway.foregrounds, [true, false, false])
    }

    func test_refusal_arrivingAfterAuthenticated_restatesTheStateOnce() throws {
        let (sut, gateway) = makeSUT()
        sut.connected(on: gateway)
        sut.authenticated([try wire(authenticatedByDev)], on: gateway)

        gateway.answer(0, try wire(notAuthenticated))

        XCTAssertEqual(gateway.foregrounds, [true, true])
    }

    // MARK: - Aucune réémission en boucle

    func test_restatement_refusedInItsTurn_isNeverRepeatedOnThatConnection() throws {
        let (sut, gateway) = makeSUT()
        sut.connected(on: gateway)
        gateway.answer(0, try wire(notAuthenticated))
        sut.authenticated([try wire(authenticatedByDev)], on: gateway)

        gateway.answer(1, try wire(notAuthenticated))
        sut.authenticated([try wire(authenticatedByDev)], on: gateway)
        gateway.answer(0, try wire(notAuthenticated))

        XCTAssertEqual(gateway.foregrounds, [true, true])
    }

    func test_refusal_withAnotherCode_restatesNothing() throws {
        let (sut, gateway) = makeSUT()
        sut.connected(on: gateway)
        gateway.answer(0, try wire(invalidPayload))

        sut.authenticated([try wire(authenticatedByDev)], on: gateway)

        XCTAssertEqual(gateway.foregrounds, [true])
    }

    func test_authenticated_thatDoesNotAuthenticate_restatesNothing() throws {
        let (sut, gateway) = makeSUT()
        sut.connected(on: gateway)
        gateway.answer(0, try wire(notAuthenticated))

        sut.authenticated([try wire(authenticationRefused)], on: gateway)
        sut.authenticated([], on: gateway)

        XCTAssertEqual(gateway.foregrounds, [true])
    }

    func test_refusal_ofThePreviousConnection_restatesNothingOnTheNextOne() throws {
        let (sut, gateway) = makeSUT()
        sut.connected(on: gateway)
        sut.connected(on: gateway)

        gateway.answer(0, try wire(notAuthenticated))
        sut.authenticated([try wire(authenticatedByDev)], on: gateway)

        XCTAssertEqual(gateway.foregrounds, [true, true], "seules les deux connexions ont parlé")
    }

    // MARK: - Repli : la passerelle de `main` n'accuse pas

    func test_connected_againstAGatewayThatNeverAcknowledges_restatesNothingAndTheNextConnectionReplays() throws {
        let (sut, gateway) = makeSUT()
        sut.declare(false, on: nil)
        sut.connected(on: gateway)

        sut.authenticated([try wire(authenticatedByMain)], on: gateway)
        gateway.answer(0, noAck)
        sut.authenticated([try wire(authenticatedByMain)], on: gateway)
        XCTAssertEqual(gateway.foregrounds, [false], "sans accusé, l'état n'est pas redit")

        sut.connected(on: gateway)

        XCTAssertEqual(gateway.foregrounds, [false, false], "la connexion suivante le rejoue")
    }

    // MARK: - Le gestionnaire de socket mène au rapporteur

    func test_emitAppForeground_onTheManager_isReplayedAtTheNextConnection() {
        let manager = MessageSocketManager.shared
        let gateway = RecordingGateway()

        manager.emitAppForeground(false)
        manager.appState.connected(on: gateway)

        XCTAssertEqual(gateway.foregrounds, [false])
    }

    func test_authenticatedRoute_ofTheMessageTable_tellsTheReporterTheSocketIsAuthenticated() throws {
        let manager = MessageSocketManager.shared
        let gateway = RecordingGateway()
        let route = try XCTUnwrap(MessageSocketRoutes.all(for: manager).first { $0.event == .authenticated })
        manager.appState.connected(on: gateway)

        route.receive([try wire(authenticatedByDev)])
        gateway.answer(0, try wire(notAuthenticated))

        XCTAssertEqual(gateway.foregrounds, [true, true])
        XCTAssertTrue(manager.marksDeliveredItself, "la même route apprend toujours les capacités servies")
    }

    func test_handleTransportConnected_onTheManager_voidsTheRefusalOfThePreviousConnection() async throws {
        let manager = MessageSocketManager.shared
        let gateway = RecordingGateway()
        let route = try XCTUnwrap(MessageSocketRoutes.all(for: manager).first { $0.event == .authenticated })
        manager.appState.connected(on: gateway)

        manager.handleTransportConnected()
        await settleMainHops()
        route.receive([try wire(authenticatedByDev)])
        gateway.answer(0, try wire(notAuthenticated))

        XCTAssertEqual(gateway.foregrounds, [true])
    }
}
