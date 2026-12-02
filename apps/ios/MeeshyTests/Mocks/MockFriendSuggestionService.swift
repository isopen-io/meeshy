import Foundation
import MeeshySDK
import XCTest

final class MockFriendSuggestionService: FriendSuggestionServiceProviding, @unchecked Sendable {
    init() {}

    // MARK: - Stubbing

    var suggestionsResult: Result<FriendSuggestionsResponse, Error> = .success(
        FriendSuggestionsResponse(day: "2026-12-02", dailyLimit: 6, refreshesAt: "2026-12-03T00:00:00.000Z", suggestions: [])
    )
    var dismissResult: Result<Void, Error> = .success(())

    // MARK: - Call Tracking

    var suggestionsCallCount = 0
    var dismissCallCount = 0
    var lastDismissUserId: String?

    // MARK: - Protocol Conformance

    func suggestions() async throws -> FriendSuggestionsResponse {
        suggestionsCallCount += 1
        return try suggestionsResult.get()
    }

    func dismiss(userId: String) async throws {
        dismissCallCount += 1
        lastDismissUserId = userId
        try dismissResult.get()
    }

    // MARK: - Reset

    func reset() {
        suggestionsCallCount = 0
        dismissCallCount = 0
        lastDismissUserId = nil
    }
}
