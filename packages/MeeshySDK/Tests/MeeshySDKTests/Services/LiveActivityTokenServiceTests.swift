import XCTest
@testable import MeeshySDK

/// `LiveActivityTokenService` (#24881) — le jeton de l'Activité d'arrivée, rangé par la passerelle pour qu'elle la
/// mette à jour app suspendue. La passerelle fait foi (`services/gateway/src/routes/me/live-activity-tokens.ts`).
final class LiveActivityTokenServiceTests: XCTestCase {

    private let subject = "64b7f0c2e4a1b2c3d4e5f601"

    private func makeSUT(environment: String = "production") -> (service: LiveActivityTokenService, api: MockAPIClient) {
        let api = MockAPIClient()
        return (LiveActivityTokenService(api: api, apnsEnvironment: environment), api)
    }

    func test_register_arrival_postsTheKindTheSubjectTheLowercaseHexTokenAndTheEnvironment() async throws {
        let (service, api) = makeSUT(environment: "development")
        api.stubWire("/me/live-activity-tokens", json: #"{"success":true,"data":{"expiresAt":"2026-12-20T03:00:00.000Z"}}"#)

        let expiresAt = try await service.register(kind: .sharedLocationArrival, subjectUserId: subject,
                                                   token: Data([0x0A, 0xFF, 0x00, 0x7B] + Array(repeating: 0xAB, count: 12)))

        XCTAssertEqual(expiresAt, WireDate.date(from: "2026-12-20T03:00:00.000Z"))
        XCTAssertEqual(api.lastRequest?.method, "POST")
        XCTAssertEqual(api.lastRequest?.endpoint, "/me/live-activity-tokens")
        let body = try XCTUnwrap(api.lastRequest?.bodyJSON)
        XCTAssertEqual(body.keys.sorted(), ["apnsEnvironment", "kind", "subjectUserId", "token"],
                       "rien de plus que ce que le schéma strict de la passerelle admet")
        XCTAssertEqual(body["kind"] as? String, "shared-location-arrival")
        XCTAssertEqual(body["subjectUserId"] as? String, subject)
        XCTAssertEqual(body["token"] as? String, "0aff007b" + String(repeating: "ab", count: 12))
        XCTAssertEqual(body["apnsEnvironment"] as? String, "development")
    }

    func test_register_aReaderTheShareNoLongerServes_isNil_notAnError() async throws {
        let (service, api) = makeSUT()
        api.stubError("/me/live-activity-tokens", error: APIError.serverError(404, "LIVE_ACTIVITY_NOT_SHARED"))

        let expiresAt = try await service.register(kind: .sharedLocationArrival, subjectUserId: subject,
                                                   token: Data(repeating: 1, count: 16))

        XCTAssertNil(expiresAt, "un 404 dit que l'arrivée n'est plus servie : l'Activité se ferme, rien n'est à réessayer")
    }

    func test_register_aNetworkFailure_isAnError_soTheHostRetriesLater() async {
        let (service, api) = makeSUT()
        api.stubError("/me/live-activity-tokens", error: APIError.serverError(500, nil))

        do {
            _ = try await service.register(kind: .sharedLocation, subjectUserId: subject, token: Data(repeating: 1, count: 16))
            XCTFail("une panne ne doit pas passer pour un refus")
        } catch {}
    }

    func test_kinds_areTheGatewayKinds() {
        XCTAssertEqual(LiveActivityTokenKind.sharedLocation.rawValue, "shared-location")
        XCTAssertEqual(LiveActivityTokenKind.sharedLocationArrival.rawValue, "shared-location-arrival")
    }
}
