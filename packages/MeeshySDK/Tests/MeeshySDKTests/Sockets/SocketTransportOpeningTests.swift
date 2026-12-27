import XCTest
@testable import MeeshySDK

/// #26648 — la socket s'ouvre en WebSocket ; le long-polling ne sert plus que de repli, et un réseau qui laisse
/// pendre la montée ne condamne pas le temps réel.
final class SocketTransportOpeningTests: XCTestCase {

    private final class Script: Sendable {
        let network = Locked<NetworkMonitor.ConnectionType>(.wifi)
        let online = Locked<Bool>(true)
        let slept = Locked<[Duration]>([])
    }

    /// `expires: false` — un délai qui ne finit qu'à l'annulation.
    private func makeOpening(
        _ script: Script,
        memory: SocketTransportMemory,
        expires: Bool
    ) -> SocketTransportOpening {
        SocketTransportOpening(
            memory: memory,
            network: { script.network.read { $0 } },
            isOnline: { script.online.read { $0 } },
            sleep: { duration in
                script.slept.mutate { (all: inout [Duration]) -> Void in all.append(duration) }
                guard !expires else { return true }
                return await cancellableSleep(for: .seconds(3_600))
            }
        )
    }

    // MARK: - Le premier transport

    func test_nextMode_onAFreshProcess_opensAsWebSocket() {
        let opening = makeOpening(Script(), memory: SocketTransportMemory(), expires: false)

        XCTAssertEqual(opening.nextMode(), .webSocket)
    }

    // MARK: - Le repli

    func test_unansweredWebSocket_rebuildsOnce_andTheNextOpeningStartsInPolling() async {
        let script = Script()
        let opening = makeOpening(script, memory: SocketTransportMemory(), expires: true)
        let rebuilt = expectation(description: "le transport est rebâti")

        XCTAssertEqual(opening.nextMode(), .webSocket)
        opening.watchHandshake { rebuilt.fulfill() }
        await fulfillment(of: [rebuilt], timeout: 2)

        XCTAssertEqual(opening.nextMode(), .pollingFirst)
        XCTAssertEqual(script.slept.read { $0 }, [SocketTransportOpening.handshakeGrace])
    }

    /// Le long-polling connaît ses erreurs et sa reprise : le surveiller le rebâtirait en boucle.
    func test_pollingOpening_isNotWatched() async {
        let script = Script()
        let memory = SocketTransportMemory()
        memory.webSocketUnanswered(on: .wifi)
        let opening = makeOpening(script, memory: memory, expires: true)
        let rebuilt = expectation(description: "aucune reconstruction")
        rebuilt.isInverted = true

        XCTAssertEqual(opening.nextMode(), .pollingFirst)
        opening.watchHandshake { rebuilt.fulfill() }
        await fulfillment(of: [rebuilt], timeout: 0.3)

        XCTAssertEqual(script.slept.read { $0 }, [])
    }

    func test_offline_silenceSaysNothingAboutTheWebSocket() async {
        let script = Script()
        script.online.mutate { (online: inout Bool) -> Void in online = false }
        let opening = makeOpening(script, memory: SocketTransportMemory(), expires: true)
        let rebuilt = expectation(description: "aucune reconstruction hors ligne")
        rebuilt.isInverted = true

        XCTAssertEqual(opening.nextMode(), .webSocket)
        opening.watchHandshake { rebuilt.fulfill() }
        await fulfillment(of: [rebuilt], timeout: 0.3)

        XCTAssertEqual(opening.nextMode(), .webSocket)
    }

    func test_settledHandshake_neverRebuilds() async {
        let opening = makeOpening(Script(), memory: SocketTransportMemory(), expires: false)
        let rebuilt = expectation(description: "aucune reconstruction après la connexion")
        rebuilt.isInverted = true

        XCTAssertEqual(opening.nextMode(), .webSocket)
        opening.watchHandshake { rebuilt.fulfill() }
        opening.settle()
        await fulfillment(of: [rebuilt], timeout: 0.3)

        XCTAssertEqual(opening.nextMode(), .webSocket)
    }

    // MARK: - Ce qui est retenu, et pour combien de temps

    func test_blockedNetwork_isRememberedPerInterface_forBothSockets() {
        let memory = SocketTransportMemory()
        memory.webSocketUnanswered(on: .wifi)
        let script = Script()
        let messages = makeOpening(script, memory: memory, expires: false)
        let social = makeOpening(script, memory: memory, expires: false)

        XCTAssertEqual(messages.nextMode(), .pollingFirst)
        XCTAssertEqual(social.nextMode(), .pollingFirst, "un réseau qui bloque l'une bloque l'autre")

        script.network.mutate { (network: inout NetworkMonitor.ConnectionType) -> Void in network = .cellular }
        XCTAssertEqual(messages.nextMode(), .webSocket, "le cellulaire n'hérite pas du blocage du Wi-Fi")
    }

    /// La montée réussie depuis le long-polling prouve que le réseau laisse passer le WebSocket.
    func test_openedWebSocket_forgetsTheBlock() {
        let memory = SocketTransportMemory()
        memory.webSocketUnanswered(on: .wifi)
        let opening = makeOpening(Script(), memory: memory, expires: false)
        XCTAssertEqual(opening.nextMode(), .pollingFirst)

        opening.webSocketOpened()

        XCTAssertEqual(opening.nextMode(), .webSocket)
    }
}
