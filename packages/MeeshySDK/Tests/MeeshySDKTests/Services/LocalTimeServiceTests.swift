import XCTest
@testable import MeeshySDK

/// `LocalTimeService` (#18739) : le rapport d'un fuseau IANA, l'instantané servi à moi et la coupure globale.
final class LocalTimeServiceTests: XCTestCase {

    private func makeSUT() -> (service: LocalTimeService, api: MockAPIClient) {
        let api = MockAPIClient()
        return (LocalTimeService(api: api), api)
    }

    func test_report_putsTheTimeZoneOnly_andReadsTheCanonicalForm() async {
        let (service, api) = makeSUT()
        api.stubWire("/me/device/time-zone", json: #"{"success":true,"data":{"timeZone":"Asia/Kolkata"}}"#)

        let outcome = await service.report(timeZone: "Asia/Calcutta")

        XCTAssertEqual(api.lastRequest?.method, "PUT")
        XCTAssertEqual(api.lastRequest?.bodyJSON?.keys.sorted(), ["timeZone"])
        XCTAssertEqual(api.lastRequest?.bodyJSON?["timeZone"] as? String, "Asia/Calcutta")
        XCTAssertEqual(outcome, .stored(timeZone: "Asia/Kolkata"))
    }

    func test_report_aFailureIsFailed() async {
        let (service, api) = makeSUT()
        api.stubError("/me/device/time-zone", error: URLError(.notConnectedToInternet))
        let outcome = await service.report(timeZone: "Europe/Paris")
        XCTAssertEqual(outcome, .failed)
    }

    func test_snapshot_getsTheServedZones() async throws {
        let (service, api) = makeSUT()
        api.stubWire("/relations/local-times",
                     json: #"{"success":true,"data":{"items":[{"userId":"u1","timeZone":"Asia/Tokyo"}]}}"#)

        let items = try await service.snapshot()

        XCTAssertEqual(api.lastRequest?.method, "GET")
        XCTAssertEqual(items, [LocalTimeState(userId: "u1", timeZone: "Asia/Tokyo")])
    }

    func test_emitterSettings_readAndPutSharingEnabledOnly() async throws {
        let (service, api) = makeSUT()
        api.stubWire("/me/device/time-zone/settings", json: #"{"success":true,"data":{"sharingEnabled":false}}"#)

        let read = try await service.emitterSettings()
        XCTAssertFalse(read.sharingEnabled)

        _ = try await service.updateEmitterSettings(sharingEnabled: false)
        XCTAssertEqual(api.lastRequest?.method, "PUT")
        XCTAssertEqual(api.lastRequest?.bodyJSON?.keys.sorted(), ["sharingEnabled"])
    }
}
