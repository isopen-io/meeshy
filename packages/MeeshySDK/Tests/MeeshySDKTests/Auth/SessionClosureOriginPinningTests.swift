import XCTest
@testable import MeeshySDK

/// **Le jeton d'un compte quitté ne part que vers le serveur qui l'a émis (#21244, É1, F2).**
///
/// Changer de compte applique le nouvel environnement pendant que la sortie du
/// compte quitté retire encore ses jetons push et ferme sa session, avec des
/// réessais étalés sur plusieurs secondes. Si la requête lisait l'environnement
/// au moment de partir, le JWT du staging partait à la production, dont le 401
/// était pris pour « session déjà close » : la fermeture en attente s'effaçait
/// sans que le staging ait rien reçu. L'origine est donc FIXÉE dans la requête.
@MainActor
final class SessionClosureOriginPinningTests: XCTestCase {

    nonisolated private static let production = MeeshyConfig.ServerEnvironment.production.origin
    nonisolated private static let staging = MeeshyConfig.ServerEnvironment.staging.origin
    private static let noDelay: [TimeInterval] = [0, 0, 0]

    private var savedOrigin = ""
    private var savedHost = ""

    override func setUp() async throws {
        try await super.setUp()
        savedOrigin = MeeshyConfig.shared.persistedServerOrigin
        savedHost = MeeshyConfig.shared.customHost
        OriginWireStub.reset()
    }

    override func tearDown() async throws {
        OriginWireStub.reset()
        MeeshyConfig.shared.applyServerOrigin(savedOrigin)
        MeeshyConfig.shared.customHost = savedHost
        try await super.tearDown()
    }

    private func makeService() -> AuthService {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [OriginWireStub.self]
        let client = APIClient(urlSession: URLSession(configuration: config))
        return AuthService(api: client, pinned: client)
    }

    // MARK: - La sortie d'un compte

    func test_run_environmentSwitchedDuringTheExit_everyRequestStillGoesToTheIssuingServer() async {
        MeeshyConfig.shared.applyServerOrigin(Self.staging)
        let production = Self.production
        OriginWireStub.onRequest = { MeeshyConfig.shared.applyServerOrigin(production) }

        let closed = await AuthServerLogout.run(
            token: "T-staging", using: makeService(), unregisteringPushDevice: PushDeviceRelease(deviceId: "install-1"),
            serverOrigin: Self.staging, delays: Self.noDelay)

        XCTAssertTrue(closed)
        XCTAssertEqual(OriginWireStub.hosts, ["gate.staging.meeshy.me", "gate.staging.meeshy.me"],
                       "le retrait des jetons push ET la fermeture partent au staging, même après le passage en production")
    }

    func test_endSession_pinsTheOriginItWasGiven_notTheOneCurrentWhenItSends() async {
        MeeshyConfig.shared.applyServerOrigin(Self.production)

        await AuthServerLogout.endSession(
            token: "T-staging", using: makeService(), keychain: OriginKeychain(), sessionReopened: { false },
            serverOrigin: Self.staging, delays: Self.noDelay)

        XCTAssertFalse(OriginWireStub.hosts.isEmpty)
        XCTAssertEqual(Set(OriginWireStub.hosts), ["gate.staging.meeshy.me"], "aucun appel vers la production")
    }

    // MARK: - Le rejeu des fermetures en attente

    private func record(_ origin: String?, token: String, in keychain: OriginKeychain) {
        PendingSessionClosures(keychain: keychain).record(PendingSessionClosure(
            userId: "alice", token: token, deviceId: nil, recordedAt: Date(timeIntervalSince1970: 1_800_000_000),
            serverOrigin: origin))
    }

    func test_replayPending_stagingClosureWhileInProduction_isClosedOnTheStagingServer() async {
        MeeshyConfig.shared.applyServerOrigin(Self.production)
        let keychain = OriginKeychain()
        record(Self.staging, token: "T-staging", in: keychain)

        await AuthServerLogout.replayPending(
            using: makeService(), keychain: keychain, currentSession: { (nil, nil) }, restoreRegistrations: {},
            delays: Self.noDelay)

        XCTAssertEqual(OriginWireStub.hosts, ["gate.staging.meeshy.me"])
        XCTAssertTrue(PendingSessionClosures(keychain: keychain).all().isEmpty)
    }

    func test_replayPending_closureWrittenBeforeTheOrigin_isReplayedOnlyAgainstProduction() async {
        MeeshyConfig.shared.applyServerOrigin(Self.staging)
        let keychain = OriginKeychain()
        record(nil, token: "T-legacy", in: keychain)

        await AuthServerLogout.replayPending(
            using: makeService(), keychain: keychain, currentSession: { (nil, nil) }, restoreRegistrations: {},
            delays: Self.noDelay)

        XCTAssertEqual(OriginWireStub.hosts, ["gate.meeshy.me"],
                       "une build Release d'avant la mise à jour ne parlait qu'à la production")
    }
}

// MARK: - Doubles

private final class OriginKeychain: KeychainStoring, @unchecked Sendable {
    private let lock = NSLock()
    private var store: [String: String] = [:]

    func save(_ value: String, forKey key: String, account: String?) throws { lock.withLock { store[key] = value } }
    func load(forKey key: String, account: String?) -> String? { lock.withLock { store[key] } }
    func delete(forKey key: String, account: String?) { lock.withLock { _ = store.removeValue(forKey: key) } }
    func saveAsync(_ value: String, forKey key: String, account: String?) async throws { try save(value, forKey: key, account: account) }
    func loadAsync(forKey key: String, account: String?) async -> String? { load(forKey: key, account: account) }
}

/// Note l'hôte de chaque requête, répond 200, et peut changer d'environnement pendant la sortie.
private final class OriginWireStub: URLProtocol {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var _hosts: [String] = []
    nonisolated(unsafe) static var onRequest: (@Sendable () -> Void)?

    static var hosts: [String] { lock.withLock { _hosts } }

    static func reset() {
        lock.withLock { _hosts = [] }
        onRequest = nil
    }

    override nonisolated class func canInit(with request: URLRequest) -> Bool { true }
    override nonisolated class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override nonisolated func startLoading() {
        Self.lock.withLock { Self._hosts.append(request.url?.host ?? "") }
        Self.onRequest?()
        let response = HTTPURLResponse(
            url: request.url ?? URL(string: "https://stub.meeshy.test")!,
            statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(#"{"success":true,"data":{}}"#.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override nonisolated func stopLoading() {}
}
