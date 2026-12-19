import XCTest
@testable import MeeshySDK

/// `CallAvailabilityService` (#18743) : la pose d'une durée FERMÉE avec le fuseau, l'extinction, mon état relu sur tous
/// mes appareils, le rattrapage et l'exclusion par personne — les refus lus par leur STATUT, jamais par leur phrase.
final class CallAvailabilityServiceTests: XCTestCase {

    private func makeSUT() -> (service: CallAvailabilityService, api: MockAPIClient) {
        let api = MockAPIClient()
        return (CallAvailabilityService(api: api), api)
    }

    private let ackJSON = #"{"success":true,"data":{"recorded":true,"since":"2026-12-04T17:30:00.000Z","availableUntil":"2026-12-04T18:30:00.000Z","servedCount":4}}"#

    func test_set_putsTheDurationAndTheZone_andReadsTheAck() async {
        let (service, api) = makeSUT()
        api.stubWire("/me/call-availability", json: ackJSON)
        let outcome = await service.set(.hour, timezone: "Europe/Paris")
        XCTAssertEqual(api.lastRequest?.method, "PUT")
        XCTAssertEqual(api.lastRequest?.bodyJSON?.keys.sorted(), ["timezone", "until"])
        XCTAssertEqual(api.lastRequest?.bodyJSON?["until"] as? String, "hour")
        guard case .set(let ack) = outcome else { return XCTFail("\(outcome)") }
        XCTAssertTrue(ack.recorded)
        XCTAssertEqual(ack.servedCount, 4)
    }

    func test_set_refusals_readByStatus() async {
        let (busy, busyAPI) = makeSUT()
        busyAPI.stubError("/me/call-availability", error: MeeshyError.server(statusCode: 503, message: "Réessayez"))
        let busyOutcome = await busy.set(.evening, timezone: "Europe/Paris")
        XCTAssertEqual(busyOutcome, .busy)

        let (rejected, rejectedAPI) = makeSUT()
        rejectedAPI.stubError("/me/call-availability", error: MeeshyError.server(statusCode: 400, message: "fuseau"))
        let rejectedOutcome = await rejected.set(.evening, timezone: "Mars/Olympus")
        XCTAssertEqual(rejectedOutcome, .rejected)

        let (offline, offlineAPI) = makeSUT()
        offlineAPI.stubError("/me/call-availability", error: URLError(.notConnectedToInternet))
        let failed = await offline.set(.hour, timezone: "Europe/Paris")
        XCTAssertEqual(failed, .failed)
    }

    func test_clear_deletes_andReadsCleared_orBusy() async {
        let (service, api) = makeSUT()
        api.stubWire("/me/call-availability", json: #"{"success":true,"data":{"cleared":true}}"#)
        let outcome = await service.clear()
        XCTAssertEqual(api.lastRequest?.method, "DELETE")
        XCTAssertEqual(outcome, .cleared(true))

        let (busy, busyAPI) = makeSUT()
        busyAPI.stubError("/me/call-availability", error: MeeshyError.server(statusCode: 503, message: "Réessayez"))
        let busyOutcome = await busy.clear()
        XCTAssertEqual(busyOutcome, .busy)
    }

    func test_mine_readsMyWindow() async throws {
        let (service, api) = makeSUT()
        api.stubWire("/me/call-availability", json: #"{"success":true,"data":{"available":true,"since":"2026-12-04T17:30:00.000Z","availableUntil":"2026-12-04T18:30:00.000Z"}}"#)
        let mine = try await service.mine()
        XCTAssertEqual(api.lastRequest?.method, "GET")
        XCTAssertEqual(mine?.until, WireDate.date(from: "2026-12-04T18:30:00.000Z"))
    }

    func test_snapshotAndPersonSettings() async throws {
        let (service, api) = makeSUT()
        api.stubWire("/relations/call-availability", json: #"{"success":true,"data":{"items":[{"userId":"u1","since":"2026-12-04T17:30:00.000Z","until":"2026-12-04T18:30:00.000Z"},{"userId":"u2","since":"?","until":"2026-12-04T18:30:00.000Z"}]}}"#)
        let items = try await service.snapshot()
        XCTAssertEqual(items.map(\.userId), ["u1"])

        api.stubWire("/relations/u1/call-availability/settings", json: #"{"success":true,"data":{"userId":"u1","shared":true}}"#)
        let read = try await service.personSettings(userId: "u1")
        XCTAssertTrue(read.isShared)
        _ = try await service.updatePersonSettings(userId: "u1", isShared: false)
        XCTAssertEqual(api.lastRequest?.method, "PUT")
        XCTAssertEqual(api.lastRequest?.bodyJSON?.keys.sorted(), ["shared"])
        XCTAssertEqual(api.lastRequest?.bodyJSON?["shared"] as? Bool, false)
    }
}
