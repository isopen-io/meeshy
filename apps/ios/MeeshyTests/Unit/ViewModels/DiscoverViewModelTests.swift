import XCTest
@testable import Meeshy
import MeeshySDK

@MainActor
final class DiscoverViewModelTests: XCTestCase {

    // MARK: - Lifecycle

    override func setUp() async throws {
        try await super.setUp()
        // Un test voisin peut laisser une demande en attente dans ce singleton.
        FriendshipCache.shared.clear()
    }

    override func tearDown() async throws {
        FriendshipCache.shared.clear()
        try await super.tearDown()
    }

    // MARK: - Factory

    private func makeSUT(
        friendService: MockFriendService = MockFriendService(),
        userService: MockUserService = MockUserService()
    ) -> (sut: DiscoverViewModel, friendService: MockFriendService, userService: MockUserService) {
        let sut = DiscoverViewModel(friendService: friendService, userService: userService)
        return (sut, friendService, userService)
    }

    private static let stubSearchResults: [UserSearchResult] = {
        let json = """
        [
            {"id":"u1","username":"alice","displayName":"Alice","avatar":null,"isOnline":true},
            {"id":"u2","username":"bob","displayName":"Bob","avatar":null,"isOnline":false}
        ]
        """
        return JSONStub.decode(json)
    }()

    // MARK: - performSearch

    func test_performSearch_withResults_populatesSearchResults() async {
        let (sut, _, userService) = makeSUT()
        userService.searchUsersResult = .success(Self.stubSearchResults)
        sut.searchQuery = "ali"

        await sut.performSearch()

        XCTAssertEqual(sut.searchResults.count, 2)
        XCTAssertEqual(userService.searchUsersCallCount, 1)
        XCTAssertFalse(sut.isSearching)
    }

    func test_performSearch_emptyResults_clearsSearchResults() async {
        let (sut, _, userService) = makeSUT()
        userService.searchUsersResult = .success([])
        sut.searchQuery = "nonexistent"

        await sut.performSearch()

        XCTAssertTrue(sut.searchResults.isEmpty)
    }

    func test_performSearch_queryTooShort_clearsResults() async {
        let (sut, _, userService) = makeSUT()
        sut.searchQuery = "a"

        await sut.performSearch()

        XCTAssertTrue(sut.searchResults.isEmpty)
        XCTAssertEqual(userService.searchUsersCallCount, 0)
    }

    func test_performSearch_error_clearsResults() async {
        let (sut, _, userService) = makeSUT()
        userService.searchUsersResult = .failure(NSError(domain: "test", code: 500))
        sut.searchQuery = "alice"

        await sut.performSearch()

        XCTAssertTrue(sut.searchResults.isEmpty)
        XCTAssertFalse(sut.isSearching)
    }

    func test_performSearch_trimsWhitespace() async {
        let (sut, _, userService) = makeSUT()
        userService.searchUsersResult = .success(Self.stubSearchResults)
        sut.searchQuery = "  alice  "

        await sut.performSearch()

        XCTAssertEqual(userService.searchUsersCallCount, 1)
        XCTAssertEqual(userService.lastSearchUsersQuery, "alice")
    }

    // MARK: - sendEmailInvitation

    func test_sendEmailInvitation_success_clearsEmailText() async {
        let (sut, friendService, _) = makeSUT()
        friendService.sendEmailInvitationResult = .success(())
        sut.emailText = "friend@example.com"

        await sut.sendEmailInvitation()

        XCTAssertEqual(sut.emailText, "")
        XCTAssertEqual(friendService.sendEmailInvitationCallCount, 1)
        XCTAssertEqual(friendService.lastInvitationEmail, "friend@example.com")
        XCTAssertFalse(sut.isSendingInvite)
    }

    func test_sendEmailInvitation_emptyEmail_doesNotSend() async {
        let (sut, friendService, _) = makeSUT()
        sut.emailText = "   "

        await sut.sendEmailInvitation()

        XCTAssertEqual(friendService.sendEmailInvitationCallCount, 0)
    }

    // MARK: - Aucune requête sous deux caractères (#21317)

    /// La passerelle refuse une recherche vide : la liste « à requête vide » d'autrefois n'existe plus,
    /// et rien ne part tant que la saisie ne fait pas deux caractères.
    func test_performSearch_emptyOrBlankQuery_neverCallsTheNetwork() async {
        let (sut, _, userService) = makeSUT()
        for query in ["", "   ", " a "] {
            sut.searchQuery = query

            await sut.performSearch()
        }

        XCTAssertEqual(userService.searchUsersCallCount, 0)
        XCTAssertTrue(sut.searchResults.isEmpty)
        XCTAssertFalse(sut.isSearching)
    }

    func test_performSearch_queryShortenedBelowTwoCharacters_clearsThePreviousResults() async {
        let (sut, _, userService) = makeSUT()
        userService.searchUsersResult = .success(Self.stubSearchResults)
        sut.searchQuery = "ali"
        await sut.performSearch()

        sut.searchQuery = "a"
        await sut.performSearch()

        XCTAssertTrue(sut.searchResults.isEmpty)
        XCTAssertEqual(userService.searchUsersCallCount, 1)
    }

    func test_isQueryActive_followsTheTwoCharacterThreshold() {
        let (sut, _, _) = makeSUT()
        let expectations = ["": false, " a ": false, "ab": true, "  ab  ": true]
        for (query, isActive) in expectations {
            sut.searchQuery = query

            XCTAssertEqual(sut.isQueryActive, isActive, "« \(query) »")
        }
    }

    func test_source_noEmptyQuerySearchSurvives() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Contacts/DiscoverViewModel.swift")
        let source = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))

        XCTAssertFalse(source.contains("searchUsers(query: \"\""))
        XCTAssertFalse(source.contains("loadSuggestions"))
    }

    // MARK: - Réponses dans le désordre

    /// « ab » part, puis « abc » ; la réponse de « ab » revient la DERNIÈRE.
    /// Elle remplaçait les résultats de ce qui est tapé.
    func test_performSearch_aSlowerOlderQuery_doesNotOverwriteTheCurrentResults() async {
        let (sut, _, userService) = makeSUT()
        let release = AsyncStream<Void>.makeStream()
        let started = AsyncStream<Void>.makeStream()
        userService.searchUsersGate = { query in
            guard query == "ab" else { return }
            started.continuation.yield()
            for await _ in release.stream { break }
        }
        let old = UserSearchResult(id: "old", username: "abby", displayName: "Abby", avatar: nil, isOnline: false)
        let current = UserSearchResult(id: "current", username: "abc", displayName: "Abc", avatar: nil, isOnline: false)

        userService.searchUsersResult = .success([old])
        sut.searchQuery = "ab"
        let slow = Task { await sut.performSearch() }
        for await _ in started.stream { break }

        userService.searchUsersResult = .success([current])
        sut.searchQuery = "abc"
        await sut.performSearch()

        release.continuation.yield()
        await slow.value

        XCTAssertEqual(sut.searchResults.map(\.id), ["current"])
    }
}
