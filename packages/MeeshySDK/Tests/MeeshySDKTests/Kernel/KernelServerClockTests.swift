import Foundation
import Testing
@testable import MeeshySDK

/// #24587 — une échéance du Kernel se juge à l'heure du serveur, même sur un appareil mal réglé.
@Suite(.serialized)
struct KernelServerClockTests {

    private static func header(_ date: Date) -> String {
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.timeZone = TimeZone(identifier: "GMT")
        format.dateFormat = "EEE, dd MMM yyyy HH:mm:ss 'GMT'"
        return format.string(from: date)
    }

    @Test func theLead_isWhatTheDeviceIsAheadBy() {
        let server = Date(timeIntervalSince1970: 1_800_000_000)
        #expect(KernelServerClock.lead(over: Self.header(server), now: server.addingTimeInterval(7_200)) == 7_200)
        #expect(KernelServerClock.lead(over: Self.header(server), now: server.addingTimeInterval(-600)) == -600)
        #expect(KernelServerClock.lead(over: Self.header(server), now: server.addingTimeInterval(2)) == 0, "le trajet n'est pas un écart")
        #expect(KernelServerClock.lead(over: nil) == 0)
        #expect(KernelServerClock.lead(over: "hier") == 0)
    }

    private func service(_ status: Int, _ body: String, serverIsBehindBy gap: TimeInterval) throws -> KernelService {
        ClockStubProtocol.answer = (status, Data(body.utf8), Self.header(Date().addingTimeInterval(-gap)))
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [ClockStubProtocol.self]
        let api = APIClient(urlSession: URLSession(configuration: configuration))
        api.authToken = "jeton"
        let defaults = try #require(UserDefaults(suiteName: "kernel-clock"))
        return KernelService(api: api, capabilities: GatewayCapabilityMemory(defaults: defaults), openings: KernelOpenings(), account: { "a" })
    }

    /// L'appareil avance de deux heures : la pause d'une heure lui reste devant, au lieu de sembler finie.
    @Test func aDeviceAhead_stillSeesTheWholePause() async throws {
        let until = Date().addingTimeInterval(-3_600)
        let text = until.formatted(.iso8601)
        let kernel = try service(200, #"{"success":true,"data":{"state":"ACTIVE","ready":true,"lockedUntil":"\#(text)"}}"#, serverIsBehindBy: 7_200)
        let served = try #require(try await kernel.status().lockedUntil)
        #expect(abs(served.timeIntervalSince(Date()) - 3_600) < 10)
    }

    @Test func aRefusal_carriesItsPauseOnTheDeviceClockToo() async throws {
        let text = Date().addingTimeInterval(-3_600).formatted(.iso8601)
        let kernel = try service(423, #"{"success":false,"error":"x","code":"KERNEL_LOCKED","lockedUntil":"\#(text)","consecutiveFailures":3}"#,
                                 serverIsBehindBy: 7_200)
        do {
            _ = try await kernel.unlockFinish(loginId: "l", finishLoginRequest: "f", session: nil)
            Issue.record("une pause refuse l'ouverture")
        } catch KernelServiceError.locked(let until, let failures) {
            #expect(failures == 3)
            #expect(abs(try #require(until).timeIntervalSince(Date()) - 3_600) < 10)
        }
    }

    /// #26535 — la pause des ouvertures interrompues se lit, elle aussi en heure de l'appareil.
    @Test func aPauseForInterruptedOpenings_isRead_onTheDeviceClock() async throws {
        let text = Date().addingTimeInterval(-3_600).formatted(.iso8601)
        let kernel = try service(200, #"{"success":true,"data":{"state":"ACTIVE","ready":true,"consecutiveFailures":0,"unlockRetryAt":"\#(text)"}}"#,
                                 serverIsBehindBy: 7_200)
        let status = try await kernel.status()
        #expect(status.lockedUntil == nil)
        #expect(abs(try #require(status.unlockRetryAt).timeIntervalSince(Date()) - 3_600) < 10)
    }

    /// #26665 — l'essai gardé après une panne se juge à cette échéance : elle suit l'horloge de l'appareil.
    @Test func anAttempt_expiresOnTheDeviceClock() async throws {
        let text = Date().addingTimeInterval(-7_080).formatted(.iso8601)
        let kernel = try service(200, #"{"success":true,"data":{"loginId":"l","loginResponse":"r","expiresAt":"\#(text)"}}"#,
                                 serverIsBehindBy: 7_200)
        let started = try await kernel.unlockStart(target: "VAULT", startLoginRequest: "l", session: nil)
        #expect(abs(started.expiresAt.timeIntervalSince(Date()) - 120) < 10)
    }

    @Test(arguments: [(#","reason":"interrupted""#, true), ("", false)])
    func anOpeningThatMustWait_saysUntilWhen_andWhy(reason: String, interrupted: Bool) async throws {
        let text = Date().addingTimeInterval(-3_600).formatted(.iso8601)
        let kernel = try service(409, #"{"success":false,"error":"x","code":"KERNEL_ATTEMPT_IN_PROGRESS","retryAt":"\#(text)"\#(reason)}"#,
                                 serverIsBehindBy: 7_200)
        do {
            _ = try await kernel.unlockStart(target: "VAULT", startLoginRequest: "l", session: nil)
            Issue.record("une ouverture en attente refuse la suivante")
        } catch KernelServiceError.attemptInProgress(let until, let isPause) {
            #expect(isPause == interrupted)
            #expect(abs(try #require(until).timeIntervalSince(Date()) - 3_600) < 10)
        }
    }
}

private final class ClockStubProtocol: URLProtocol {
    nonisolated(unsafe) static var answer: (status: Int, body: Data, date: String) = (200, Data(), "")
    override nonisolated class func canInit(with request: URLRequest) -> Bool { true }
    override nonisolated class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override nonisolated func startLoading() {
        guard let url = request.url,
              let response = HTTPURLResponse(url: url, statusCode: Self.answer.status, httpVersion: "HTTP/1.1",
                                             headerFields: ["Date": Self.answer.date]) else { return }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Self.answer.body)
        client?.urlProtocolDidFinishLoading(self)
    }
    override nonisolated func stopLoading() {}
}
