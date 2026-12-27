import Foundation
import Testing
@testable import MeeshySDK

/// #26665 — la base du serveur manque pendant la vérification d'un code : la même demande se refait, un petit nombre de
/// fois, et une panne qui dure ne dit jamais que le code est faux.
@Suite(.serialized)
struct KernelVerificationReplayTests {

    private static let opened = ReplayStub.Answer(200, #"{"success":true,"data":{"sessionToken":"s","expiresAt":"2026-12-27T10:15:00.000Z","epoch":1}}"#)
    private static let outage = ReplayStub.Answer(503, #"{"success":false,"error":"x","code":"KERNEL_UNAVAILABLE","retryAfter":2}"#, retryAfter: "2")
    private static let noAttempt = ReplayStub.Answer(409, #"{"success":false,"error":"x","code":"KERNEL_NO_ATTEMPT"}"#)
    private static let wrong = ReplayStub.Answer(403, #"{"success":false,"error":"x","code":"KERNEL_WRONG_CODE","consecutiveFailures":1}"#)

    private actor Pauses {
        private(set) var taken: [TimeInterval] = []
        func take(_ pause: TimeInterval) { taken.append(pause) }
    }
    private let pauses = Pauses()

    private func withService(_ answers: [ReplayStub.Answer], _ run: (KernelService) async throws -> Void) async throws {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [ReplayStub.self]
        ReplayStub.answers = answers
        ReplayStub.bodies = []
        let session = URLSession(configuration: configuration)
        defer { session.invalidateAndCancel() }
        let api = APIClient(urlSession: session, replayPause: { _ in })
        api.authToken = "jeton"
        let suite = "kernel-replay-\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        try await run(KernelService(api: api, capabilities: GatewayCapabilityMemory(defaults: defaults), openings: KernelOpenings(),
                                    account: { "a" }, replayPause: { [pauses] in await pauses.take($0) }))
    }

    private func finish(_ service: KernelService) async throws -> KernelSessionGrant {
        try await service.unlockFinish(loginId: "essai", finishLoginRequest: "preuve", session: nil)
    }

    @Test func aBriefOutage_sendsTheSameRequestAgain_afterTheServedDelay() async throws {
        try await withService([Self.outage, Self.outage, Self.opened]) { service in
            let grant = try await finish(service)

            #expect(grant.sessionToken == "s")
            #expect(ReplayStub.bodies.count == 3)
            #expect(Set(ReplayStub.bodies).count == 1, "la même demande, au même essai")
            #expect(ReplayStub.bodies.first?.contains(#""loginId":"essai""#) == true)
            #expect(await pauses.taken == [2, 2])
        }
    }

    @Test func anOutageThatLasts_saysTheServerIsSilent_afterThreeRequests() async throws {
        try await withService([Self.outage]) { service in
            await #expect(throws: KernelServiceError.serverSilent(retryAfter: 2)) { _ = try await finish(service) }
            #expect(ReplayStub.bodies.count == 3)
        }
    }

    /// La place rendue pendant la panne : l'essai n'existe plus, et rien ne dit que le code était faux.
    @Test func anAttemptGoneAfterAnOutage_saysTheServerIsSilent() async throws {
        try await withService([Self.outage, Self.noAttempt]) { service in
            await #expect(throws: KernelServiceError.serverSilent(retryAfter: nil)) { _ = try await finish(service) }
        }
        try await withService([Self.noAttempt]) { service in
            await #expect(throws: KernelServiceError.server(status: 409)) { _ = try await finish(service) }
        }
    }

    @Test func aLongDelay_isNotWaitedFor() async throws {
        try await withService([.init(503, "{}", retryAfter: "60")]) { service in
            await #expect(throws: KernelServiceError.serverSilent(retryAfter: 60)) { _ = try await finish(service) }
            #expect(ReplayStub.bodies.count == 1)
            #expect(await pauses.taken.isEmpty)
        }
    }

    @Test(arguments: [nil, "bientôt", "-1", "inf"] as [String?])
    func aClosedKernel_givesNoDelay_andIsNotAskedAgain(delay: String?) async throws {
        try await withService([.init(503, #"{"code":"KERNEL_UNAVAILABLE"}"#, retryAfter: delay)]) { service in
            await #expect(throws: KernelServiceError.unavailable) { _ = try await finish(service) }
            #expect(ReplayStub.bodies.count == 1)
        }
    }

    @Test func aWrongCodeNotYetCounted_isDeclaredAgain_andTheCountIsServed() async throws {
        try await withService([Self.outage, Self.wrong]) { service in
            let refusal = await service.unlockAbort(loginId: "essai")

            guard case .wrongCode(let failure) = refusal else { Issue.record("\(refusal)"); return }
            #expect(failure.consecutiveFailures == 1)
            #expect(ReplayStub.bodies.count == 2)
            #expect(Set(ReplayStub.bodies).count == 1)
        }
    }

    /// La panne passe au début de l'ouverture : la personne n'a pas à retaper son code.
    @Test func aBriefOutageBeforeTheAttempt_asksForItAgain() async throws {
        let started = ReplayStub.Answer(200, #"{"success":true,"data":{"loginId":"essai","loginResponse":"r","expiresAt":"2026-12-27T10:02:00.000Z"}}"#)
        try await withService([Self.outage, started]) { service in
            let attempt = try await start(service)

            #expect(attempt.loginId == "essai")
            #expect(ReplayStub.bodies.count == 2)
            #expect(Set(ReplayStub.bodies).count == 1, "la même demande")
            #expect(await pauses.taken == [2])
        }
    }

    @Test func anOutageBeforeTheAttempt_thatLasts_saysTheServerIsSilent() async throws {
        try await withService([Self.outage]) { service in
            await #expect(throws: KernelServiceError.serverSilent(retryAfter: 2)) { _ = try await start(service) }
            #expect(ReplayStub.bodies.count == 3)
        }
    }

    private func start(_ service: KernelService) async throws -> KernelService.UnlockStarted {
        try await service.unlockStart(target: "VAULT", startLoginRequest: "q", session: nil)
    }
}

private final class ReplayStub: URLProtocol {
    struct Answer: Sendable {
        let status: Int
        let body: String
        let retryAfter: String?

        init(_ status: Int, _ body: String, retryAfter: String? = nil) {
            self.status = status
            self.body = body
            self.retryAfter = retryAfter
        }
    }

    /// Dans l'ordre ; la dernière se répète.
    nonisolated(unsafe) static var answers: [Answer] = []
    nonisolated(unsafe) static var bodies: [String] = []

    override nonisolated class func canInit(with request: URLRequest) -> Bool { true }
    override nonisolated class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override nonisolated func startLoading() {
        guard let url = request.url, let answer = Self.answers.first,
              let response = HTTPURLResponse(url: url, statusCode: answer.status, httpVersion: "HTTP/1.1",
                                             headerFields: answer.retryAfter.map { ["Retry-After": $0] }) else { return }
        if Self.answers.count > 1 { Self.answers.removeFirst() }
        Self.bodies.append(Self.sorted(request))
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(answer.body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override nonisolated func stopLoading() {}

    /// L'encodeur ne promet pas l'ordre des clés : le corps se compare clés triées.
    private nonisolated static func sorted(_ request: URLRequest) -> String {
        guard let stream = request.httpBodyStream else { return "" }
        stream.open()
        defer { stream.close() }
        var data = Data(), buffer = [UInt8](repeating: 0, count: 4096)
        while case let count = stream.read(&buffer, maxLength: buffer.count), count > 0 { data.append(contentsOf: buffer[..<count]) }
        let json = (try? JSONSerialization.jsonObject(with: data)) ?? [String: Any]()
        return (try? JSONSerialization.data(withJSONObject: json, options: .sortedKeys)).map { String(decoding: $0, as: UTF8.self) } ?? ""
    }
}
