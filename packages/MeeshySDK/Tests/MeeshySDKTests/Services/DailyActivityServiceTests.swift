import XCTest
@testable import MeeshySDK

/// `DailyActivityService` (#18750) : le rapport du podomètre, l'accord versionné, les états de mes Sangs et l'exclusion
/// par personne — les refus lus par leur STATUT, jamais par leur phrase.
final class DailyActivityServiceTests: XCTestCase {

    private func makeSUT() -> (service: DailyActivityService, api: MockAPIClient) {
        let api = MockAPIClient()
        return (DailyActivityService(api: api), api)
    }

    private let report = DailyActivityReport(day: "2026-12-04", steps: 6_432, distanceMeters: 4_210, timezone: "Europe/Paris")

    func test_report_postsTheStrictBody_andReadsTheAck() async {
        let (service, api) = makeSUT()
        api.stubWire("/me/device/activity", json: #"{"success":true,"data":{"recorded":true,"steps":6400,"distanceMeters":4200}}"#)
        let outcome = await service.report(report)
        XCTAssertEqual(api.lastRequest?.method, "POST")
        XCTAssertEqual(api.lastRequest?.bodyJSON?.keys.sorted(), ["day", "distanceMeters", "steps", "timezone"])
        XCTAssertEqual(outcome, .accepted(DailyActivityReportAck(recorded: true, steps: 6_400, distanceMeters: 4_200)))
    }

    func test_report_refusals_readByStatus() async {
        let (consent, consentAPI) = makeSUT()
        consentAPI.stubError("/me/device/activity", error: MeeshyError.forbidden(reason: "accord requis", body: nil))
        let consentOutcome = await consent.report(report)
        XCTAssertEqual(consentOutcome, .consentRequired)

        let (wrongDay, wrongDayAPI) = makeSUT()
        wrongDayAPI.stubError("/me/device/activity", error: MeeshyError.server(statusCode: 400, message: "jour"))
        let wrongDayOutcome = await wrongDay.report(report)
        XCTAssertEqual(wrongDayOutcome, .rejected)

        let (busy, busyAPI) = makeSUT()
        busyAPI.stubError("/me/device/activity", error: MeeshyError.server(statusCode: 503, message: "Réessayez"))
        let busyOutcome = await busy.report(report)
        XCTAssertEqual(busyOutcome, .failed)

        let (offline, offlineAPI) = makeSUT()
        offlineAPI.stubError("/me/device/activity", error: URLError(.notConnectedToInternet))
        let offlineOutcome = await offline.report(report)
        XCTAssertEqual(offlineOutcome, .failed)
    }

    func test_consentSettings_readsTheCurrentVersion() async throws {
        let (service, api) = makeSUT()
        api.stubWire("/me/device/activity/settings", json: #"{"success":true,"data":{"consentedAt":null,"consentVersion":null,"currentVersion":"2026-12-04"}}"#)
        let settings = try await service.consentSettings()
        XCTAssertEqual(api.lastRequest?.method, "GET")
        XCTAssertEqual(settings.currentVersion, "2026-12-04")
        XCTAssertFalse(settings.isConsented)
    }

    func test_updateConsent_sendsTheReadVersion_andReadsTheSaved() async {
        let (service, api) = makeSUT()
        api.stubWire("/me/device/activity/settings", json: #"{"success":true,"data":{"consentedAt":"2026-12-04T10:00:00.000Z","consentVersion":"2026-12-04","currentVersion":"2026-12-04"}}"#)
        let outcome = await service.updateConsent(.consent(version: "2026-12-04"))
        XCTAssertEqual(api.lastRequest?.method, "PUT")
        XCTAssertEqual(api.lastRequest?.bodyJSON?.keys.sorted(), ["consented", "version"])
        guard case .saved(let settings) = outcome else { return XCTFail("\(outcome)") }
        XCTAssertTrue(settings.isConsented)
    }

    func test_updateConsent_refusals_readByStatus() async {
        let (minor, minorAPI) = makeSUT()
        minorAPI.stubError("/me/device/activity/settings", error: MeeshyError.forbidden(reason: nil, body: nil))
        let minorOutcome = await minor.updateConsent(.consent(version: "2026-12-04"))
        XCTAssertEqual(minorOutcome, .minor)

        let (stale, staleAPI) = makeSUT()
        staleAPI.stubError("/me/device/activity/settings", error: MeeshyError.server(statusCode: 400, message: "périmé"))
        let staleOutcome = await stale.updateConsent(.consent(version: "2026-10-01"))
        XCTAssertEqual(staleOutcome, .staleVersion)

        let (busy, busyAPI) = makeSUT()
        busyAPI.stubError("/me/device/activity/settings", error: MeeshyError.server(statusCode: 503, message: "Réessayez"))
        let busyOutcome = await busy.updateConsent(.withdraw)
        XCTAssertEqual(busyOutcome, .busy)

        let (offline, offlineAPI) = makeSUT()
        offlineAPI.stubError("/me/device/activity/settings", error: URLError(.notConnectedToInternet))
        let failed = await offline.updateConsent(.withdraw)
        XCTAssertEqual(failed, .failed)
    }

    func test_snapshotAndPersonSettings() async throws {
        let (service, api) = makeSUT()
        api.stubWire("/relations/activity", json: #"{"success":true,"data":{"items":[{"userId":"u1","day":"2026-12-04","steps":6400,"updatedAt":"2026-12-04T14:05:00.000Z","expiresAt":"2026-12-05T01:00:00.000Z"},{"userId":"u2","day":"?","steps":1,"updatedAt":"2026-12-04T14:05:00.000Z","expiresAt":"2026-12-05T01:00:00.000Z"}]}}"#)
        let items = try await service.snapshot()
        XCTAssertEqual(items.map(\.userId), ["u1"])
        XCTAssertNil(items.first?.distanceMeters)

        api.stubWire("/relations/u1/activity/settings", json: #"{"success":true,"data":{"userId":"u1","shared":true,"lockedByLevel":false}}"#)
        let read = try await service.personSettings(userId: "u1")
        XCTAssertTrue(read.isShared)
        _ = try await service.updatePersonSettings(userId: "u1", isShared: false)
        XCTAssertEqual(api.lastRequest?.method, "PUT")
        XCTAssertEqual(api.lastRequest?.bodyJSON?.keys.sorted(), ["shared"])
        XCTAssertEqual(api.lastRequest?.bodyJSON?["shared"] as? Bool, false)
    }
}
