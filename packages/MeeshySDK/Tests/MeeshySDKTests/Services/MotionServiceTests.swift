import XCTest
@testable import MeeshySDK

/// `MotionService` (#18742) : un mode rapporté, les refus lus par leur statut, la coupure globale et l'accord par personne.
final class MotionServiceTests: XCTestCase {

    private func makeSUT() -> (service: MotionService, api: MockAPIClient) {
        let api = MockAPIClient()
        return (MotionService(api: api), api)
    }

    private let report = MotionReport(mode: .cycling, since: Date(timeIntervalSince1970: 1_800_000_000))

    func test_report_postsModeAndSince_andReadsRecorded() async {
        let (service, api) = makeSUT()
        api.stubWire("/me/device/motion", json: #"{"success":true,"data":{"recorded":true}}"#)
        let outcome = await service.report(report)
        XCTAssertEqual(api.lastRequest?.method, "POST")
        XCTAssertEqual(api.lastRequest?.bodyJSON?.keys.sorted(), ["mode", "since"])
        XCTAssertEqual(outcome, .recorded)
    }

    func test_report_notRecorded_isIgnored() async {
        let (service, api) = makeSUT()
        api.stubWire("/me/device/motion", json: #"{"success":true,"data":{"recorded":false}}"#)
        let outcome = await service.report(report)
        XCTAssertEqual(outcome, .ignored)
    }

    func test_report_aBadInstantIsRejected_busyOrOfflineFails() async {
        let (old, oldAPI) = makeSUT()
        oldAPI.stubError("/me/device/motion", error: MeeshyError.server(statusCode: 400, message: "Début trop ancien"))
        let rejected = await old.report(report)
        XCTAssertEqual(rejected, .rejected)

        let (busy, busyAPI) = makeSUT()
        busyAPI.stubError("/me/device/motion", error: MeeshyError.server(statusCode: 503, message: "Réessayez"))
        let failedBusy = await busy.report(report)
        XCTAssertEqual(failedBusy, .failed)

        let (offline, offlineAPI) = makeSUT()
        offlineAPI.stubError("/me/device/motion", error: URLError(.notConnectedToInternet))
        let failed = await offline.report(report)
        XCTAssertEqual(failed, .failed)
    }

    func test_emitterSettings_readAndWriteTheGlobalSwitch() async throws {
        let (service, api) = makeSUT()
        api.stubWire("/me/device/motion/settings", json: #"{"success":true,"data":{"sharingEnabled":true}}"#)
        let read = try await service.emitterSettings()
        XCTAssertTrue(read.sharingEnabled)
        _ = try await service.updateEmitterSettings(sharingEnabled: false)
        XCTAssertEqual(api.lastRequest?.method, "PUT")
        XCTAssertEqual(api.lastRequest?.bodyJSON?.keys.sorted(), ["sharingEnabled"])
    }

    func test_snapshotAndPersonSettings() async throws {
        let (service, api) = makeSUT()
        api.stubWire("/relations/motion", json: #"{"success":true,"data":{"items":[{"userId":"u1","mode":"automotive","since":"2026-11-30T08:12:00.000Z","expiresAt":"2026-11-30T08:50:00.000Z"},{"userId":"u2","mode":"skiing","since":"2026-11-30T08:12:00.000Z","expiresAt":"2026-11-30T08:50:00.000Z"}]}}"#)
        let items = try await service.snapshot()
        XCTAssertEqual(items.map(\.userId), ["u1"])

        api.stubWire("/relations/u1/motion/settings", json: #"{"success":true,"data":{"userId":"u1","shared":false,"lockedByLevel":false,"bloodBundleAccepted":true}}"#)
        let read = try await service.personSettings(userId: "u1")
        XCTAssertFalse(read.isShared)
        _ = try await service.updatePersonSettings(userId: "u1", isShared: true)
        XCTAssertEqual(api.lastRequest?.method, "PUT")
        XCTAssertEqual(api.lastRequest?.bodyJSON?.keys.sorted(), ["shared"])
    }
}
