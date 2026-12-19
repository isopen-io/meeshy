import XCTest
@testable import MeeshySDK

/// Le défi de groupe (#21073) : la semaine se lit et le choix s'écrit chacun à SON adresse, l'identifiant de
/// conversation encodé, et un refus 409 reste typé.
final class GameGroupChallengeServiceTests: XCTestCase {

    private func makeSUT() -> (service: GameService, mock: MockAPIClient) {
        let mock = MockAPIClient()
        return (GameService(api: mock), mock)
    }

    private static let week = #"{"success":true,"data":{"weekKey":"2026-11-30","eligible":true,"proposals":[{"key":"group-messages","partTarget":20,"commonTarget":60}],"chosen":null}}"#
    private static let chosen = #"{"success":true,"data":{"weekKey":"2026-11-30","eligible":true,"proposals":[{"key":"group-messages","partTarget":20,"commonTarget":60}],"chosen":{"key":"group-messages","partTarget":20,"commonTarget":60}}}"#

    func test_fetchGroupChallengeWeek_readsTheWeekAtTheConversationAddress() async throws {
        let (service, mock) = makeSUT()
        mock.stubWire("/me/game/group-challenges/65a1b2c3d4e5f6a7b8c9d0e1", json: Self.week)

        let week = try await service.fetchGroupChallengeWeek(conversationId: "65a1b2c3d4e5f6a7b8c9d0e1")

        XCTAssertEqual(mock.lastRequest?.endpoint, "/me/game/group-challenges/65a1b2c3d4e5f6a7b8c9d0e1")
        XCTAssertEqual(mock.lastRequest?.rejectionPolicy, .structured, "un refus 409 dit sa raison")
        XCTAssertEqual(week.proposals.map(\.key), ["group-messages"])
        XCTAssertNil(week.chosen)
    }

    func test_chooseGroupChallenge_postsTheTemplateAndTheRequestId() async throws {
        let (service, mock) = makeSUT()
        mock.stubWire("/me/game/group-challenges/65a1b2c3d4e5f6a7b8c9d0e1/choose", json: Self.chosen)

        let week = try await service.chooseGroupChallenge(
            conversationId: "65a1b2c3d4e5f6a7b8c9d0e1", templateKey: "group-messages", requestId: "choose-req-0001")

        XCTAssertEqual(mock.lastRequest?.endpoint, "/me/game/group-challenges/65a1b2c3d4e5f6a7b8c9d0e1/choose")
        XCTAssertEqual(mock.lastRequest?.method, "POST")
        XCTAssertEqual(mock.lastRequest?.rejectionPolicy, .structured)
        XCTAssertEqual(mock.lastRequest?.bodyJSON?["templateKey"] as? String, "group-messages")
        XCTAssertEqual(mock.lastRequest?.bodyJSON?["requestId"] as? String, "choose-req-0001")
        XCTAssertEqual(week.chosen?.key, "group-messages")
    }

    func test_groupChallengeAddresses_encodeTheConversationSegment() {
        XCTAssertEqual(MeEndpoint.gameGroupChallengeWeek(conversationId: "a/../b").path,
                       "/api/v1/me/game/group-challenges/a%2F%2E%2E%2Fb")
        XCTAssertEqual(MeEndpoint.gameGroupChallengeChoose(conversationId: "a?b").path,
                       "/api/v1/me/game/group-challenges/a%3Fb/choose")
    }
}
