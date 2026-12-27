import Foundation
import Testing
@testable import MeeshySDK

/// #26067 — le vrai service face à une passerelle d'avant l'essai : le code se pose comme avant, et le Kernel reste offert.
@Suite(.serialized)
struct KernelCodeTrialRouteTests {

    private static let routeAbsent = #"{"message":"Route POST:/api/v1/me/kernel/code/trial not found","error":"Not Found","statusCode":404}"#

    /// Ce que l'essai rend, et ce que l'app retient alors du Kernel sur ce serveur.
    private func trial(status: Int, body: String) async throws -> (trial: Result<KernelCodeTrial?, any Error>, kernel: GatewayCapabilityVerdict) {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [TrialStubProtocol.self]
        TrialStubProtocol.answer = (status, Data(body.utf8))
        let session = URLSession(configuration: configuration)
        defer { session.invalidateAndCancel() }
        let api = APIClient(urlSession: session, replayPause: { _ in })
        api.authToken = "jeton"
        let suite = "kernel-trial-\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let memory = GatewayCapabilityMemory(defaults: defaults)
        let service = KernelService(api: api, capabilities: memory)
        let result: Result<KernelCodeTrial?, any Error>
        do {
            result = .success(try await service.codeTrial(target: "VAULT", mode: .inherited, registrationRecord: "r", wrappedKey: "w",
                                                          startLoginRequest: "q", session: "s"))
        } catch {
            result = .failure(error)
        }
        return (result, memory.verdict(.kernel))
    }

    @Test func aMissingTrialRoute_skipsTheTrial_andKeepsTheKernelOffered() async throws {
        let answer = try await trial(status: 404, body: Self.routeAbsent)
        #expect(try answer.trial.get() == nil)
        #expect(answer.kernel != .absent)
    }

    /// Une panne passagère n'est pas une absence : l'essai ne se saute pas.
    @Test func anOutage_isAnError() async throws {
        let answer = try await trial(status: 503, body: #"{"success":false,"error":"x","code":"KERNEL_UNAVAILABLE"}"#)
        #expect(throws: KernelServiceError.unavailable) { try answer.trial.get() }
    }

    @Test func aMissingVault_isAnError() async throws {
        let answer = try await trial(status: 404, body: #"{"success":false,"error":"NO_VAULT","code":"KERNEL_NO_VAULT"}"#)
        #expect(throws: KernelServiceError.noVault) { try answer.trial.get() }
    }

    @Test func aServedTrial_isRead() async throws {
        let answer = try await trial(status: 200, body: #"{"success":true,"data":{"wrappedKey":"w","loginResponse":"r","trialToken":"t"}}"#)
        #expect(try answer.trial.get() == KernelCodeTrial(wrappedKey: "w", loginResponse: "r", trialToken: "t"))
    }
}

private final class TrialStubProtocol: URLProtocol {
    nonisolated(unsafe) static var answer: (status: Int, body: Data) = (500, Data())

    override nonisolated class func canInit(with request: URLRequest) -> Bool { true }
    override nonisolated class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override nonisolated func startLoading() {
        guard let url = request.url,
              let response = HTTPURLResponse(url: url, statusCode: Self.answer.status, httpVersion: "HTTP/1.1", headerFields: nil) else { return }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Self.answer.body)
        client?.urlProtocolDidFinishLoading(self)
    }
    override nonisolated func stopLoading() {}
}
