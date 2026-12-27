import Foundation
import Testing
@testable import MeeshySDK

/// #22782 — ce que l'app dit à la passerelle de son lancement, et une révocation manquée qui se compte.
@Suite(.serialized)
struct KernelOpeningsTests {

    private static let grant = #"{"success":true,"data":{"sessionToken":"s","expiresAt":"2026-12-25T10:15:00.000Z","epoch":1}}"#

    /// Le compte de l'app, que les témoins changent.
    private actor Account {
        var id = "a"
        func become(_ id: String) { self.id = id }
    }
    private let account = Account()

    private func withService(_ run: (KernelService, KernelOpenings) async throws -> Void) async throws {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [OpeningStubProtocol.self]
        OpeningStubProtocol.bodies = []
        OpeningStubProtocol.answer = (200, Data(Self.grant.utf8))
        let session = URLSession(configuration: configuration)
        defer { session.invalidateAndCancel() }
        let api = APIClient(urlSession: session, replayPause: { _ in })
        api.authToken = "jeton"
        let suite = "kernel-openings-\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let openings = KernelOpenings()
        try await run(KernelService(api: api, capabilities: GatewayCapabilityMemory(defaults: defaults), openings: openings,
                                    account: { [account] in await account.id }), openings)
    }

    private func open(_ service: KernelService, session: String? = nil) async throws {
        _ = try await service.unlockFinish(loginId: "l", finishLoginRequest: "f", session: session)
    }

    private var announced: [Bool] { OpeningStubProtocol.bodies.map { $0["firstSinceLaunch"] as? Bool ?? false } }

    @Test func onlyTheFirstOpeningSinceLaunch_saysSo() async throws {
        try await withService { service, _ in
            try await open(service)
            try await open(service)
            #expect(announced == [true, false])
        }
    }

    @Test func aFolderOpenedUnderASession_isNotTheFirstOpening() async throws {
        try await withService { service, _ in
            try await open(service, session: "s")
            try await open(service)
            #expect(announced == [false, true])
        }
    }

    @Test func aFailedOpening_leavesItsPlaceToTheNext() async throws {
        try await withService { service, _ in
            OpeningStubProtocol.answer = (503, Data(#"{"success":false,"error":"x","code":"KERNEL_UNAVAILABLE"}"#.utf8))
            await #expect(throws: KernelServiceError.unavailable) { try await open(service) }
            OpeningStubProtocol.answer = (200, Data(Self.grant.utf8))
            try await open(service)
            #expect(announced == [true, true])
        }
    }

    /// La bascule de A vers B : la session que B a laissée au lancement d'avant se referme aussi, et celles de A vivent.
    @Test func eachAccount_announcesItsOwnFirstOpening() async throws {
        try await withService { service, _ in
            try await open(service)
            await account.become("b")
            try await open(service)
            try await open(service)
            await account.become("a")
            try await open(service)
            #expect(announced == [true, true, false, false])
        }
    }

    /// La première échoue pendant qu'une seconde aboutit : la suivante se tait, sinon elle refermerait la session ouverte.
    @Test func aFailedFirstOpening_staysSilentOnceAnotherSucceeded() async throws {
        let openings = KernelOpenings()
        #expect(await openings.take(for: "a"))
        _ = try await openings.opening(for: "a") { first in #expect(!first) }

        await openings.giveBack(for: "a")

        #expect(await !openings.take(for: "a"))
    }

    /// Son Kernel tout juste créé vit encore : l'ouverture suivante ne doit pas le refermer.
    @Test func aCreation_countsAsTheFirstOpening() async throws {
        try await withService { service, _ in
            _ = try await service.setupFinish(.init(registrationRecord: "r", wrappedMasterKey: "m", categories: [], epoch: 1), origin: nil, proof: nil)
            try await open(service)
            #expect(announced == [false, false])
        }
    }

    @Test(arguments: [(200, "{}", 0), (503, "{}", 1), (403, #"{"code":"KERNEL_SESSION_REQUIRED"}"#, 0)])
    func aLockThatDoesNotArrive_isCounted(status: Int, body: String, expected: Int) async throws {
        try await withService { service, openings in
            OpeningStubProtocol.answer = (status, Data(body.utf8))
            await service.lock(session: "s")
            #expect(await openings.unrevoked == expected)
        }
    }
}

private final class OpeningStubProtocol: URLProtocol {
    nonisolated(unsafe) static var answer: (status: Int, body: Data) = (500, Data())
    nonisolated(unsafe) static var bodies: [[String: Any]] = []

    override nonisolated class func canInit(with request: URLRequest) -> Bool { true }
    override nonisolated class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override nonisolated func startLoading() {
        guard let url = request.url,
              let response = HTTPURLResponse(url: url, statusCode: Self.answer.status, httpVersion: "HTTP/1.1", headerFields: nil) else { return }
        Self.bodies.append(Self.json(of: request))
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Self.answer.body)
        client?.urlProtocolDidFinishLoading(self)
    }
    override nonisolated func stopLoading() {}

    private nonisolated static func json(of request: URLRequest) -> [String: Any] {
        guard let stream = request.httpBodyStream else { return [:] }
        stream.open()
        defer { stream.close() }
        var data = Data(), buffer = [UInt8](repeating: 0, count: 4096)
        while case let count = stream.read(&buffer, maxLength: buffer.count), count > 0 { data.append(contentsOf: buffer[..<count]) }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
    }
}
