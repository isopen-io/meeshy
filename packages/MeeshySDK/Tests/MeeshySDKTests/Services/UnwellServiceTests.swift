import XCTest
@testable import MeeshySDK

/// `UnwellService` (#18749) : un état fermé déclaré d'un geste, « Ça va mieux », l'accord versionné et l'exclusion par
/// personne — les refus lus par leur STATUT, jamais par leur phrase.
final class UnwellServiceTests: XCTestCase {

    private func makeSUT() -> (service: UnwellService, api: MockAPIClient) {
        let api = MockAPIClient()
        return (UnwellService(api: api), api)
    }

    private let ackJSON = #"{"success":true,"data":{"recorded":true,"since":"2026-11-30T14:10:00.000Z","expiresAt":"2026-12-01T02:10:00.000Z","servedCount":2}}"#

    func test_declare_postsAClosedState_andReadsTheAck() async {
        let (service, api) = makeSUT()
        api.stubWire("/me/health/unwell", json: ackJSON)
        let outcome = await service.declare()
        XCTAssertEqual(api.lastRequest?.method, "POST")
        XCTAssertEqual(api.lastRequest?.bodyJSON?.keys.sorted(), ["state"])
        XCTAssertEqual(api.lastRequest?.bodyJSON?["state"] as? String, "unwell")
        guard case .declared(let ack) = outcome else { return XCTFail("\(outcome)") }
        XCTAssertTrue(ack.recorded)
        XCTAssertEqual(ack.servedCount, 2)
    }

    func test_declare_forbidden_opensTheConsent() async {
        let (service, api) = makeSUT()
        api.stubError("/me/health/unwell", error: MeeshyError.forbidden(reason: "accord requis", body: nil))
        let outcome = await service.declare()
        XCTAssertEqual(outcome, .consentRequired)
    }

    func test_declare_busyOrOffline_isBusyOrFailed() async {
        let (busy, busyAPI) = makeSUT()
        busyAPI.stubError("/me/health/unwell", error: MeeshyError.server(statusCode: 503, message: "Réessayez"))
        let busyOutcome = await busy.declare()
        XCTAssertEqual(busyOutcome, .busy)

        let (offline, offlineAPI) = makeSUT()
        offlineAPI.stubError("/me/health/unwell", error: URLError(.notConnectedToInternet))
        let failed = await offline.declare()
        XCTAssertEqual(failed, .failed)
    }

    func test_clear_deletes_andReadsCleared() async {
        let (service, api) = makeSUT()
        api.stubWire("/me/health/unwell", json: #"{"success":true,"data":{"cleared":true}}"#)
        let outcome = await service.clear()
        XCTAssertEqual(api.lastRequest?.method, "DELETE")
        XCTAssertEqual(outcome, .cleared(true))
    }

    func test_clear_busy_isBusy() async {
        let (service, api) = makeSUT()
        api.stubError("/me/health/unwell", error: MeeshyError.server(statusCode: 503, message: "Réessayez"))
        let outcome = await service.clear()
        XCTAssertEqual(outcome, .busy)
    }

    func test_consentSettings_readsTheCurrentVersion() async throws {
        let (service, api) = makeSUT()
        api.stubWire("/me/health/unwell/settings", json: #"{"success":true,"data":{"consentedAt":null,"consentVersion":null,"currentVersion":"2026-11-30"}}"#)
        let settings = try await service.consentSettings()
        XCTAssertEqual(api.lastRequest?.method, "GET")
        XCTAssertEqual(settings.currentVersion, "2026-11-30")
        XCTAssertFalse(settings.isConsented)
    }

    func test_updateConsent_sendsTheReadVersion_andReadsTheSaved() async {
        let (service, api) = makeSUT()
        api.stubWire("/me/health/unwell/settings", json: #"{"success":true,"data":{"consentedAt":"2026-11-30T14:00:00.000Z","consentVersion":"2026-11-30","currentVersion":"2026-11-30"}}"#)
        let outcome = await service.updateConsent(.consent(version: "2026-11-30"))
        XCTAssertEqual(api.lastRequest?.method, "PUT")
        XCTAssertEqual(api.lastRequest?.bodyJSON?.keys.sorted(), ["consented", "version"])
        guard case .saved(let settings) = outcome else { return XCTFail("\(outcome)") }
        XCTAssertTrue(settings.isConsented)
    }

    func test_updateConsent_refusals_readByStatus() async {
        let (minor, minorAPI) = makeSUT()
        minorAPI.stubError("/me/health/unwell/settings", error: MeeshyError.forbidden(reason: nil, body: nil))
        let minorOutcome = await minor.updateConsent(.consent(version: "2026-11-30"))
        XCTAssertEqual(minorOutcome, .minor)

        let (stale, staleAPI) = makeSUT()
        staleAPI.stubError("/me/health/unwell/settings", error: MeeshyError.server(statusCode: 400, message: "périmé"))
        let staleOutcome = await stale.updateConsent(.consent(version: "2026-10-01"))
        XCTAssertEqual(staleOutcome, .staleVersion)

        let (busy, busyAPI) = makeSUT()
        busyAPI.stubError("/me/health/unwell/settings", error: MeeshyError.server(statusCode: 503, message: "Réessayez"))
        let busyOutcome = await busy.updateConsent(.withdraw)
        XCTAssertEqual(busyOutcome, .busy)

        let (offline, offlineAPI) = makeSUT()
        offlineAPI.stubError("/me/health/unwell/settings", error: URLError(.notConnectedToInternet))
        let failed = await offline.updateConsent(.withdraw)
        XCTAssertEqual(failed, .failed)
    }

    func test_snapshotAndPersonSettings() async throws {
        let (service, api) = makeSUT()
        api.stubWire("/relations/unwell", json: #"{"success":true,"data":{"items":[{"userId":"u1","since":"2026-11-30T14:10:00.000Z","expiresAt":"2026-12-01T02:10:00.000Z"},{"userId":"u2","since":"?","expiresAt":"2026-12-01T02:10:00.000Z"}]}}"#)
        let items = try await service.snapshot()
        XCTAssertEqual(items.map(\.userId), ["u1"])

        api.stubWire("/relations/u1/unwell/settings", json: #"{"success":true,"data":{"userId":"u1","shared":true,"lockedByLevel":false}}"#)
        let read = try await service.personSettings(userId: "u1")
        XCTAssertTrue(read.isShared)
        _ = try await service.updatePersonSettings(userId: "u1", isShared: false)
        XCTAssertEqual(api.lastRequest?.method, "PUT")
        XCTAssertEqual(api.lastRequest?.bodyJSON?.keys.sorted(), ["shared"])
        XCTAssertEqual(api.lastRequest?.bodyJSON?["shared"] as? Bool, false)
    }
}
