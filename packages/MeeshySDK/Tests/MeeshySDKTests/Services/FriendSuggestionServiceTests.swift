import XCTest
@testable import MeeshySDK

final class FriendSuggestionServiceTests: XCTestCase {

    private func makeSUT() -> (sut: FriendSuggestionService, api: MockAPIClient) {
        let api = MockAPIClient()
        return (FriendSuggestionService(api: api), api)
    }

    func test_suggestions_servedPayload_readsTheDirectoryRouteAndDecodesIt() async throws {
        let (sut, api) = makeSUT()
        api.stubWire("/directory/suggestions", json: """
        {"success":true,"data":{"day":"2026-12-02","dailyLimit":4,"refreshesAt":"2026-12-03T00:00:00.000Z",
        "suggestions":[{"id":"u1","username":"alice","displayName":"Alice","avatarUrl":null,
        "reasons":[{"kind":"future-kind"},{"kind":"has-you-in-contacts"}]}]}}
        """)

        let response = try await sut.suggestions()

        XCTAssertEqual(api.lastRequest?.endpoint, "/directory/suggestions")
        XCTAssertEqual(api.lastRequest?.method, "GET")
        XCTAssertEqual(response.dailyLimit, 4)
        XCTAssertEqual(response.suggestions.first?.reasons, [.hasYouInContacts])
    }

    func test_suggestions_apiFailure_throws() async {
        let (sut, api) = makeSUT()
        api.errorToThrow = MeeshyError.server(statusCode: 500, message: "boom")

        do {
            _ = try await sut.suggestions()
            XCTFail("la lecture devait échouer")
        } catch {
            XCTAssertEqual(api.requestCount, 1)
        }
    }

    func test_dismiss_postsToThePersonsDismissRoute() async throws {
        let (sut, api) = makeSUT()
        api.stubWire("/directory/suggestions/u1/dismiss", json: #"{"success":true}"#)

        try await sut.dismiss(userId: "u1")

        XCTAssertEqual(api.lastRequest?.endpoint, "/directory/suggestions/u1/dismiss")
        XCTAssertEqual(api.lastRequest?.method, "POST")
    }

    func test_dismiss_apiFailure_throws() async {
        let (sut, api) = makeSUT()
        api.errorToThrow = MeeshyError.server(statusCode: 500, message: "boom")

        do {
            try await sut.dismiss(userId: "u1")
            XCTFail("l'écart devait échouer")
        } catch {
            XCTAssertEqual(api.requestCount, 1)
        }
    }
}
