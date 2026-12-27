import XCTest
@testable import MeeshySDK

/// #26650 — la remise automatique vaut pour UNE connexion : elle s'apprend de son `authenticated` et meurt avec elle.
final class SocketServedCapabilitiesTests: XCTestCase {

    private let announced: [Any] = [["success": true, "version": "1", "capabilities": ["auto-delivery", "later"]] as [String: Any]]

    override func tearDown() {
        MessageSocketManager.shared.disconnect()
        super.tearDown()
    }

    func test_learn_servesOnlyWhatWasAnnounced() {
        let sut = SocketServedCapabilities()
        XCTAssertFalse(sut.serves(SocketServedCapabilities.autoDelivery))

        sut.learn(announced)

        XCTAssertTrue(sut.serves(SocketServedCapabilities.autoDelivery))
        XCTAssertFalse(sut.serves("never-heard"))
    }

    func test_learn_anOlderGateway_orARefusal_forgetsThePreviousAnnouncement() {
        let sut = SocketServedCapabilities()
        for silent in [["success": true], ["success": false, "capabilities": ["auto-delivery"]]] as [[String: Any]] {
            sut.learn(announced)
            sut.learn([silent])
            XCTAssertFalse(sut.serves(SocketServedCapabilities.autoDelivery), "\(silent)")
        }
        sut.learn(announced)
        sut.learn([])
        XCTAssertFalse(sut.serves(SocketServedCapabilities.autoDelivery))
    }

    func test_socket_losesTheCapabilityWithItsConnection() {
        let sut = MessageSocketManager.shared
        let endings: [(String, () -> Void)] = [
            ("transport perdu", { sut.handleTransportLost() }),
            ("déconnexion", { sut.handleTransportDisconnected(retries: false) }),
            ("nouvelle connexion", { sut.handleTransportConnected() }),
            ("fermeture", { sut.disconnect() }),
        ]
        for (name, end) in endings {
            sut.capabilityRoutes.forEach { $0.receive(announced) }
            XCTAssertTrue(sut.marksDeliveredItself, name)
            end()
            XCTAssertFalse(sut.marksDeliveredItself, name)
        }
    }
}
