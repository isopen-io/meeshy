import XCTest
@testable import MeeshySDK

/// `SleepService` (#18740) : un passage rapporté, les refus lus par leur statut, l'accord et le partage par personne.
final class SleepServiceTests: XCTestCase {

    private func makeSUT() -> (service: SleepService, api: MockAPIClient) {
        let api = MockAPIClient()
        return (SleepService(api: api), api)
    }

    private let report = SleepReport(state: .asleep, since: Date(timeIntervalSince1970: 1_800_000_000), source: .inferred)

    func test_report_postsStateSinceSource_andReadsRecorded() async {
        let (service, api) = makeSUT()
        api.stubWire("/me/device/sleep", json: #"{"success":true,"data":{"recorded":true}}"#)
        let outcome = await service.report(report)
        XCTAssertEqual(api.lastRequest?.method, "POST")
        XCTAssertEqual(api.lastRequest?.bodyJSON?.keys.sorted(), ["since", "source", "state"])
        XCTAssertEqual(outcome, .recorded)
    }

    func test_report_notRecorded_isIgnored() async {
        let (service, api) = makeSUT()
        api.stubWire("/me/device/sleep", json: #"{"success":true,"data":{"recorded":false}}"#)
        let outcome = await service.report(report)
        XCTAssertEqual(outcome, .ignored)
    }

    func test_report_withoutConsentIsConsentRequired_aBadInstantIsRejected_busyOrOfflineFails() async {
        let (forbidden, forbiddenAPI) = makeSUT()
        forbiddenAPI.stubError("/me/device/sleep", error: MeeshyError.forbidden(reason: "Accord requis", body: nil))
        let consent = await forbidden.report(report)
        XCTAssertEqual(consent, .consentRequired)

        let (old, oldAPI) = makeSUT()
        oldAPI.stubError("/me/device/sleep", error: MeeshyError.server(statusCode: 400, message: "Trop ancien"))
        let rejected = await old.report(report)
        XCTAssertEqual(rejected, .rejected)

        let (busy, busyAPI) = makeSUT()
        busyAPI.stubError("/me/device/sleep", error: MeeshyError.server(statusCode: 503, message: "Occupé"))
        let failedBusy = await busy.report(report)
        XCTAssertEqual(failedBusy, .failed)

        let (offline, offlineAPI) = makeSUT()
        offlineAPI.stubError("/me/device/sleep", error: URLError(.notConnectedToInternet))
        let failed = await offline.report(report)
        XCTAssertEqual(failed, .failed)
    }

    func test_consentSettings_readsTheServedText() async throws {
        let (service, api) = makeSUT()
        api.stubWire("/me/device/sleep/settings", json: #"{"success":true,"data":{"consentedAt":null,"consentVersion":null,"currentVersion":"2026-11-19"}}"#)
        let settings = try await service.consentSettings()
        XCTAssertFalse(settings.isConsented)
        XCTAssertEqual(settings.currentVersion, "2026-11-19")
    }

    func test_updateConsent_savesOrReadsTheRefusal() async {
        let (service, api) = makeSUT()
        api.stubWire("/me/device/sleep/settings", json: #"{"success":true,"data":{"consentedAt":"2026-11-19T10:00:00.000Z","consentVersion":"2026-11-19","currentVersion":"2026-11-19"}}"#)
        let saved = await service.updateConsent(.consent(version: "2026-11-19"))
        XCTAssertEqual(api.lastRequest?.method, "PUT")
        XCTAssertEqual(api.lastRequest?.bodyJSON?["version"] as? String, "2026-11-19")
        guard case .saved(let settings) = saved else { return XCTFail("attendu .saved") }
        XCTAssertTrue(settings.isConsented)

        let (minor, minorAPI) = makeSUT()
        minorAPI.stubError("/me/device/sleep/settings", error: MeeshyError.forbidden(reason: "Réservé aux 15 ans et plus", body: nil))
        let minorOutcome = await minor.updateConsent(.consent(version: "2026-11-19"))
        XCTAssertEqual(minorOutcome, .minor)

        let (stale, staleAPI) = makeSUT()
        staleAPI.stubError("/me/device/sleep/settings", error: MeeshyError.server(statusCode: 400, message: "Texte périmé"))
        let staleOutcome = await stale.updateConsent(.consent(version: "2026-01-01"))
        XCTAssertEqual(staleOutcome, .staleVersion)

        let (offline, offlineAPI) = makeSUT()
        offlineAPI.stubError("/me/device/sleep/settings", error: URLError(.notConnectedToInternet))
        let failed = await offline.updateConsent(.withdraw)
        XCTAssertEqual(failed, .failed)
    }

    func test_snapshotAndPersonSettings() async throws {
        let (service, api) = makeSUT()
        api.stubWire("/relations/sleep", json: #"{"success":true,"data":{"items":[{"userId":"u1","state":"asleep","since":"2026-11-19T22:40:00.000Z","source":"inferred","expiresAt":"2026-11-20T10:40:00.000Z"}]}}"#)
        let items = try await service.snapshot()
        XCTAssertEqual(items.map(\.userId), ["u1"])

        api.stubWire("/relations/u1/sleep/settings", json: #"{"success":true,"data":{"userId":"u1","shared":false,"bloodLock":false,"lockedByLevel":false}}"#)
        let read = try await service.personSettings(userId: "u1")
        XCTAssertFalse(read.isShared)
        _ = try await service.updatePersonSettings(userId: "u1", isShared: true)
        XCTAssertEqual(api.lastRequest?.method, "PUT")
        XCTAssertEqual(api.lastRequest?.bodyJSON?.keys.sorted(), ["shared"])
    }
}
