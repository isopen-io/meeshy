import XCTest
@testable import MeeshySDK

/// #26644 — l'annonce de la session ne détruit plus la poignée de main que l'écran racine vient de lancer.
/// #26647 — un retour dans l'app demande au socket gardé s'il vit encore, et ne croit que l'accusé.
final class SocketSessionOpeningTests: XCTestCase {

    private var savedTokens: (auth: String?, anon: String?) = (nil, nil)

    /// `exp` loin devant : la reconstruction bâtit un transport au lieu de demander un rafraîchissement.
    private static func validJWT(_ subject: String) -> String {
        let encoded = Data(#"{"exp":4102444800,"sub":"\#(subject)"}"#.utf8).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
        return "header.\(encoded).signature"
    }

    /// Le transport du banc est scellé : la socket s'ouvre contre un port local fermé, sans sortir du poste.
    override func invokeTest() {
        SocketConfig.$loopbackOrigin.withValue(URL(string: "http://127.0.0.1:9")) { super.invokeTest() }
    }

    override func setUp() {
        super.setUp()
        savedTokens = APIClient.shared.currentTokens()
        MessageSocketManager.shared.isCallActiveGuard = nil
        SocialSocketManager.shared.isCallActiveGuard = nil
        MessageSocketManager.shared.disconnect()
        SocialSocketManager.shared.disconnect()
        APIClient.shared.setTokens(auth: Self.validJWT("a"), anonymous: nil)
    }

    override func tearDown() {
        MessageSocketManager.shared.disconnect()
        SocialSocketManager.shared.disconnect()
        APIClient.shared.setTokens(auth: savedTokens.auth, anonymous: savedTokens.anon)
        super.tearDown()
    }

    func test_openForSession_sameToken_keepsTheHandshakeInFlight() throws {
        let sut = MessageSocketManager.shared
        sut.connect()
        let opened = try XCTUnwrap(sut.socket)

        sut.openForSession()

        XCTAssertTrue(sut.socket === opened)
    }

    func test_openForSession_anotherAccount_rebuilds() throws {
        let sut = MessageSocketManager.shared
        sut.connect()
        let opened = try XCTUnwrap(sut.socket)
        APIClient.shared.setTokens(auth: Self.validJWT("b"), anonymous: nil)

        sut.openForSession()

        XCTAssertFalse(try XCTUnwrap(sut.socket) === opened)
        XCTAssertEqual(sut.handshakeToken, APIClient.shared.authToken)
    }

    func test_openForSession_nothingOpen_connects() {
        MessageSocketManager.shared.openForSession()
        XCTAssertNotNil(MessageSocketManager.shared.socket)
    }

    func test_socialOpenForSession_sameToken_keepsTheHandshake_anotherAccountRebuilds() throws {
        let sut = SocialSocketManager.shared
        sut.connect()
        let opened = try XCTUnwrap(sut.socket)

        sut.openForSession()
        XCTAssertTrue(sut.socket === opened)

        APIClient.shared.setTokens(auth: Self.validJWT("b"), anonymous: nil)
        sut.openForSession()
        XCTAssertFalse(try XCTUnwrap(sut.socket) === opened)
    }

    func test_foregroundProbe_believesOnlyAnAcceptedAck() async {
        let accepted = FakeAckEmitter(replies: [["success": true] as [String: Any]])
        let confirmed = await SocketForegroundProbe.confirms(accepted)
        XCTAssertTrue(confirmed)
        XCTAssertEqual(accepted.sentEvents, ["presence:app-state"])
        XCTAssertEqual(accepted.sentTimeouts, [SocketForegroundProbe.patience])

        let refused = await SocketForegroundProbe.confirms(
            FakeAckEmitter(replies: [["success": false, "code": "NOT_AUTHENTICATED"] as [String: Any]]))
        XCTAssertFalse(refused, "un socket que la passerelle ne connaît plus se rebâtit")

        let silent = await SocketForegroundProbe.confirms(FakeAckEmitter(replies: ["NO ACK"]))
        XCTAssertFalse(silent, "réseau mort, ou passerelle d'avant l'accusé : chemin actuel")
    }

    func test_confirmsForeground_withoutTransport_isFalseAtOnce() async {
        MessageSocketManager.shared.disconnect()
        let confirmed = await MessageSocketManager.shared.confirmsForeground()
        XCTAssertFalse(confirmed)
    }
}
