import XCTest
@testable import MeeshySDK

/// Les états de mes proches en une réponse (#26659) : la requête, la distribution bloc par bloc, et la différence entre un
/// bloc absent (« pas de réponse ») et un bloc vide (« personne »).
final class RelationStatesTests: XCTestCase {

    private func makeSUT(json: String) -> (service: RelationsService, api: MockAPIClient) {
        let api = MockAPIClient()
        api.stubWire("/relations/states", json: json)
        return (RelationsService(api: api), api)
    }

    func test_states_asksTheNamedStatesInOneRequest() async throws {
        let (service, api) = makeSUT(json: #"{"success":true,"data":{"states":{}}}"#)

        _ = try await service.states([.battery, .callAvailability])

        XCTAssertEqual(api.requestCount, 1)
        XCTAssertEqual(api.lastRequest?.endpoint, "/relations/states")
        XCTAssertEqual(api.lastRequest?.method, "GET")
        XCTAssertEqual(api.lastRequest?.queryItems, [URLQueryItem(name: "kinds", value: "battery,call-availability")])
    }

    func test_states_decodesEachBlockAsItsUnitRouteDoes() async throws {
        let (service, _) = makeSUT(json: """
        {"success":true,"data":{"states":{
          "battery":{"items":[{"userId":"u1","phase":"low","level":12,"charging":false,"lowPower":true,
                               "measuredAt":"2026-12-27T10:00:00.000Z"}]},
          "now-playing":{"items":[{"userId":"u2","category":"music","updatedAt":"2026-12-27T10:00:00.000Z",
                                   "expiresAt":"2026-12-27T10:15:00.000Z"}]}
        }}}
        """)

        let served = try await service.states([.battery, .nowPlaying])

        XCTAssertEqual(served.battery?.map(\.userId), ["u1"])
        XCTAssertEqual(served.battery?.first?.level, 12)
        XCTAssertEqual(served.nowPlaying?.map(\.userId), ["u2"])
    }

    func test_states_anAbsentBlockIsNoAnswer_anEmptyBlockIsNobody() async throws {
        let (service, _) = makeSUT(json: #"{"success":true,"data":{"states":{"sleep":{"items":[]},"motion":null}}}"#)

        let served = try await service.states([.sleep, .motion, .falls])

        XCTAssertEqual(served.sleep, [])
        XCTAssertNil(served.motion)
        XCTAssertNil(served.falls)
    }

    func test_states_ofAnOlderGateway_isUnreadable_andSaysSo() async {
        let (service, _) = makeSUT(json: #"{"success":true,"data":{"userId":"states","effectiveLevel":"PUBLIC"}}"#)
        do {
            _ = try await service.states([.sleep])
            XCTFail("la fiche d'un lien n'est pas un lot d'états")
        } catch {
            XCTAssertTrue(OlderGatewayRefusal.matches(error))
        }
    }

    func test_kind_floorsAreThoseOfTheAccessLaw() {
        XCTAssertEqual(RelationStateKind.allCases.filter { $0.minimumLevel == .friend }, [.callAvailability, .localTimes])
        XCTAssertEqual(RelationStateKind.allCases.filter { $0.minimumLevel == .close },
                       [.battery, .nowPlaying, .phoneReachability, .sleep])
        XCTAssertEqual(RelationStateKind.allCases.filter { $0.minimumLevel == .blood },
                       [.activity, .distances, .falls, .inactivity, .motion, .phoneCalls, .unwell])
    }
}
