import XCTest
@testable import Meeshy
import MeeshySDK

@MainActor
final class FriendSuggestionsViewModelTests: XCTestCase {

    // MARK: - Lifecycle

    override func setUp() async throws {
        try await super.setUp()
        await CacheCoordinator.shared.friendSuggestions.invalidate(for: FriendSuggestionsViewModel.cacheKey)
    }

    override func tearDown() async throws {
        await CacheCoordinator.shared.friendSuggestions.invalidate(for: FriendSuggestionsViewModel.cacheKey)
        try await super.tearDown()
    }

    // MARK: - Factory

    private struct ServiceFailure: Error {}

    private func makeSUT(
        served: [FriendSuggestion] = [],
        conversationCreator: MockConversationCreator = MockConversationCreator()
    ) -> (sut: FriendSuggestionsViewModel, service: MockFriendSuggestionService) {
        let service = MockFriendSuggestionService()
        service.suggestionsResult = .success(Self.response(served))
        let sut = FriendSuggestionsViewModel(
            service: service,
            networkMonitor: FakeNetworkMonitor(isOnline: true),
            conversationCreator: conversationCreator,
            currentUserId: "me"
        )
        return (sut, service)
    }

    private static func response(_ suggestions: [FriendSuggestion]) -> FriendSuggestionsResponse {
        FriendSuggestionsResponse(day: "2026-12-02", dailyLimit: 6, refreshesAt: "2026-12-03T00:00:00.000Z", suggestions: suggestions)
    }

    private static func suggestion(_ id: String) -> FriendSuggestion {
        FriendSuggestion(id: id, username: "user-\(id)", displayName: "Nom \(id)", reasons: [.mutualFriends(count: 2)])
    }

    private static let alice = suggestion("alice")
    private static let bob = suggestion("bob")
    private static let chloe = suggestion("chloe")

    // MARK: - load

    func test_load_emptyCache_fetchesAndPublishesTheSuggestions() async {
        let (sut, service) = makeSUT(served: [Self.alice, Self.bob])

        await sut.load()

        XCTAssertEqual(sut.suggestions.map(\.id), ["alice", "bob"])
        XCTAssertEqual(service.suggestionsCallCount, 1)
        XCTAssertEqual(sut.loadState, .loaded)
    }

    func test_load_freshCache_paintsTheCacheWithoutTheNetwork() async throws {
        try await CacheCoordinator.shared.friendSuggestions.save([Self.alice], for: FriendSuggestionsViewModel.cacheKey)
        let (sut, service) = makeSUT(served: [Self.bob])

        await sut.load()

        XCTAssertEqual(sut.suggestions.map(\.id), ["alice"])
        XCTAssertEqual(service.suggestionsCallCount, 0)
        XCTAssertEqual(sut.loadState, .cachedFresh)
    }

    func test_load_networkFailureOnEmptyCache_leavesTheBandEmpty() async {
        let (sut, service) = makeSUT()
        service.suggestionsResult = .failure(ServiceFailure())

        await sut.load()

        XCTAssertTrue(sut.suggestions.isEmpty)
        XCTAssertEqual(service.suggestionsCallCount, 1)
    }

    func test_load_forceNetwork_replacesTheCachedSuggestions() async throws {
        try await CacheCoordinator.shared.friendSuggestions.save([Self.alice], for: FriendSuggestionsViewModel.cacheKey)
        let (sut, service) = makeSUT(served: [Self.bob, Self.chloe])

        await sut.load(forceNetwork: true)

        XCTAssertEqual(sut.suggestions.map(\.id), ["bob", "chloe"])
        XCTAssertEqual(service.suggestionsCallCount, 1)
    }

    func test_load_success_persistsTheSuggestionsForTheNextColdStart() async {
        let (sut, _) = makeSUT(served: [Self.alice, Self.bob])

        await sut.load()

        let cached = await CacheCoordinator.shared.friendSuggestions.load(for: FriendSuggestionsViewModel.cacheKey).snapshot()
        XCTAssertEqual(cached?.map(\.id), ["alice", "bob"])
    }

    // MARK: - dismiss

    func test_dismiss_success_removesThePersonAndCallsTheService() async {
        let (sut, service) = makeSUT(served: [Self.alice, Self.bob, Self.chloe])
        await sut.load()

        await sut.dismiss(userId: "bob")

        XCTAssertEqual(sut.suggestions.map(\.id), ["alice", "chloe"])
        XCTAssertEqual(service.dismissCallCount, 1)
        XCTAssertEqual(service.lastDismissUserId, "bob")
    }

    func test_dismiss_serviceFailure_restoresThePersonAtItsPlace() async {
        let (sut, service) = makeSUT(served: [Self.alice, Self.bob, Self.chloe])
        await sut.load()
        service.dismissResult = .failure(ServiceFailure())

        await sut.dismiss(userId: "bob")

        XCTAssertEqual(sut.suggestions.map(\.id), ["alice", "bob", "chloe"])
        XCTAssertEqual(service.dismissCallCount, 1)
    }

    func test_dismiss_unknownPerson_doesNothing() async {
        let (sut, service) = makeSUT(served: [Self.alice])
        await sut.load()

        await sut.dismiss(userId: "nobody")

        XCTAssertEqual(sut.suggestions.map(\.id), ["alice"])
        XCTAssertEqual(service.dismissCallCount, 0)
    }

    func test_dismiss_success_isRememberedByTheCache() async {
        let (sut, _) = makeSUT(served: [Self.alice, Self.bob])
        await sut.load()

        await sut.dismiss(userId: "alice")

        let cached = await CacheCoordinator.shared.friendSuggestions.load(for: FriendSuggestionsViewModel.cacheKey).snapshot()
        XCTAssertEqual(cached?.map(\.id), ["bob"])
    }

    func test_dismiss_thenReloadStillServingThePerson_keepsItAway() async {
        let (sut, _) = makeSUT(served: [Self.alice, Self.bob])
        await sut.load()
        await sut.dismiss(userId: "alice")

        await sut.load(forceNetwork: true)

        XCTAssertEqual(sut.suggestions.map(\.id), ["bob"])
    }

    func test_dismiss_failureThenReload_showsThePersonAgain() async {
        let (sut, service) = makeSUT(served: [Self.alice, Self.bob])
        await sut.load()
        service.dismissResult = .failure(ServiceFailure())
        await sut.dismiss(userId: "alice")

        await sut.load(forceNetwork: true)

        XCTAssertEqual(sut.suggestions.map(\.id), ["alice", "bob"])
    }

    // MARK: - startConversation

    func test_startConversation_success_opensTheDirectConversationWithThePerson() async {
        let creator = MockConversationCreator()
        let (sut, _) = makeSUT(conversationCreator: creator)

        let conversation = await sut.startConversation(with: "alice")

        XCTAssertEqual(conversation?.id, "conv-1")
        XCTAssertEqual(creator.lastUserId, "alice")
        XCTAssertEqual(creator.lastCurrentUserId, "me")
    }

    func test_startConversation_creationFailure_returnsNil() async {
        let creator = MockConversationCreator()
        creator.result = .failure(ServiceFailure())
        let (sut, _) = makeSUT(conversationCreator: creator)

        let conversation = await sut.startConversation(with: "alice")

        XCTAssertNil(conversation)
        XCTAssertEqual(creator.createCallCount, 1)
    }

    // MARK: - Les nouveaux amis suggérés (#26118)

    private func makeSeen(_ userId: String = "me", suite: String = #function) throws -> FriendSuggestionsSeen {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        addTeardownBlock { defaults.removePersistentDomain(forName: suite) }
        return FriendSuggestionsSeen(defaults: defaults, userId: userId)
    }

    private static func proposed(_ id: String, on day: String?) -> FriendSuggestion {
        FriendSuggestion(id: id, username: id, displayName: id, suggestedOn: day)
    }

    func test_newSuggestions_openingTheFriendsView_clearsTheCount() throws {
        let seen = try makeSeen()
        let sut = NewFriendSuggestionsStore(seen: { seen })
        let queue = [Self.proposed("a", on: "2026-12-23"), Self.proposed("b", on: "2026-12-23"), Self.proposed("c", on: "2026-12-22")]

        sut.apply(queue)
        XCTAssertEqual(sut.count, 2)

        seen.mark(queue)
        sut.recount()
        XCTAssertEqual(sut.count, 0)

        sut.apply(queue + [Self.proposed("d", on: "2026-12-24")])
        XCTAssertEqual(sut.count, 1)
    }

    func test_seenDay_neverGoesBack_andStaysWithItsAccount() throws {
        let mine = try makeSeen()
        mine.mark([Self.proposed("a", on: "2026-12-23")])
        mine.mark([Self.proposed("b", on: "2026-12-20")])
        mine.mark([Self.proposed("c", on: nil)])

        XCTAssertEqual(mine.day, "2026-12-23")
        XCTAssertNil(FriendSuggestionsSeen(defaults: mine.defaults, userId: "other").day)
    }
}
