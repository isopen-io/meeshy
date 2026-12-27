import XCTest
@testable import MeeshySDK

/// `/sync` part sur la connexion d'`APIClient` (#26643) : une session à elle
/// payait sa propre poignée de main TCP/TLS à chaque réveil, sans l'épinglage
/// de certificat du reste de l'app.
final class SyncDeltaTransportSharedSessionTests: XCTestCase {

    override func tearDown() {
        SyncWireStub.reset()
        super.tearDown()
    }

    func test_defaultTransport_ridesTheSessionOfTheAPIClient() {
        XCTAssertEqual(
            URLSessionSyncDeltaTransport().sessionIdentity,
            ObjectIdentifier(APIClient.shared.urlSession)
        )
    }

    /// La session commune a un cache HTTP et 60 s de patience : la requête porte
    /// elle-même son refus du cache (`no-store`) et ses 15 s, sinon un
    /// rattrapage muet retiendrait quatre fois plus longtemps son repli.
    func test_execute_carriesItsOwnTimeoutAndSkipsTheSharedCache() async throws {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [SyncWireStub.self]
        let transport = URLSessionSyncDeltaTransport(session: URLSession(configuration: configuration))
        var request = URLRequest(url: try XCTUnwrap(URL(string: "https://gate.test/api/v1/sync")))
        request.setValue("\"v1\"", forHTTPHeaderField: "if-none-match")

        let (_, response) = try await transport.executer(request)

        let sent = try XCTUnwrap(SyncWireStub.sent.first)
        XCTAssertEqual(response.statusCode, 304)
        XCTAssertEqual(sent.timeoutInterval, 15)
        XCTAssertEqual(sent.cachePolicy, .reloadIgnoringLocalCacheData)
        XCTAssertEqual(sent.value(forHTTPHeaderField: "if-none-match"), "\"v1\"")
    }
}

private final class SyncWireStub: URLProtocol {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var requests: [URLRequest] = []

    static var sent: [URLRequest] { lock.withLock { requests } }
    static func reset() { lock.withLock { requests = [] } }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        Self.lock.withLock { Self.requests.append(request) }
        guard let url = request.url,
              let response = HTTPURLResponse(url: url, statusCode: 304, httpVersion: "HTTP/1.1", headerFields: nil)
        else { return }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}
