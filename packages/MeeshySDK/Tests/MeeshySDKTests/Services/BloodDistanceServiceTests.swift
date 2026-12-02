import XCTest
@testable import MeeshySDK

/// `BloodDistanceService` (#18752) : le rattrapage `GET /relations/distances`, un élément illisible écarté.
final class BloodDistanceServiceTests: XCTestCase {

    private func makeSUT() -> (service: BloodDistanceService, api: MockAPIClient) {
        let api = MockAPIClient()
        return (BloodDistanceService(api: api), api)
    }

    func test_snapshot_readsTheServedDistances_andDropsAnUnknownBucket() async throws {
        let (service, api) = makeSUT()
        api.stubWire("/relations/distances", json: #"{"success":true,"data":{"items":[{"userId":"u1","distance":{"meters":0,"bucket":"near"},"measuredAt":"2026-11-30T08:12:00.000Z","expiresAt":"2026-11-30T09:12:00.000Z"},{"userId":"u2","distance":{"meters":5,"bucket":"leagues"},"measuredAt":"2026-11-30T08:12:00.000Z","expiresAt":"2026-11-30T09:12:00.000Z"}]}}"#)
        let items = try await service.snapshot()
        XCTAssertEqual(api.lastRequest?.method, "GET")
        XCTAssertEqual(items.map(\.userId), ["u1"])
        XCTAssertEqual(items.first?.distance.bucket, .near)
    }

    func test_snapshot_anEmptyList_isNoDistance() async throws {
        let (service, api) = makeSUT()
        api.stubWire("/relations/distances", json: #"{"success":true,"data":{"items":[]}}"#)
        let items = try await service.snapshot()
        XCTAssertTrue(items.isEmpty)
    }
}
