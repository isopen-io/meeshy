import XCTest
import GRDB
@testable import Meeshy
import MeeshySDK

/// **La recherche dans une conversation atteint tous ses résultats** (#26913) : elle s'arrêtait aux vingt premiers, et une
/// première page vide mais suivie d'une autre (#26907, le serveur filtre après lecture) se disait « aucun résultat ».
@MainActor
final class ConversationSearchPaginationTests: XCTestCase {
    private let conversationId = "6ac1d2e3f4a5b6c7d8e9f301"
    private let senderId = "6ac1d2e3f4a5b6c7d8e9f399"

    private func makeSUT() throws -> (sut: ConversationViewModel, service: MockMessageService) {
        let pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
        let auth = MockAuthManager()
        auth.simulateLoggedIn(user: MeeshyUser(id: senderId, username: "me", displayName: "Me"))
        let service = MockMessageService()
        let sut = ConversationViewModel(
            conversationId: conversationId, unreadCount: 0, isDirect: false, participantUserId: nil,
            anonymousSession: nil, authManager: auth, messageService: service,
            conversationService: MockConversationService(), reactionService: MockReactionService(),
            reportService: MockReportService(), messageSocket: MockMessageSocket(),
            dependencies: ConversationDependencies(persistence: MessagePersistenceActor(dbWriter: pool))
        )
        sut.start()
        return (sut, service)
    }

    private func id(_ rank: Int) -> String { "6ac1d2e3f4a5b6c7d8e9" + String(format: "%04d", rank) }

    /// Une page de recherche : les messages de ces rangs, et le curseur de la suite s'il y en a une.
    private func page(_ ranks: Range<Int> = 0..<0, next: String? = nil) throws -> MessagesAPIResponse {
        let hits = ranks.map { rank in
            [
                "id": id(rank), "conversationId": conversationId, "senderId": senderId, "content": "bonjour \(rank)",
                "messageType": "text", "messageSource": "user",
                "createdAt": String(format: "2026-01-01T%02d:%02d:00.000Z", 20 - rank / 60, 59 - rank % 60),
            ]
        }
        let cursor: [String: Any] = ["hasMore": next != nil, "nextCursor": next ?? NSNull(), "limit": 20]
        return try MeeshyCoders.decoder(.api).decode(
            MessagesAPIResponse.self,
            from: JSONSerialization.data(withJSONObject: ["success": true, "data": hits, "cursorPagination": cursor])
        )
    }

    private func scrollUp(_ sut: ConversationViewModel) async {
        sut.lastOlderPaginationTime = .distantPast
        await sut.loadOlderMessages()
    }

    // MARK: - Au-delà de vingt

    func test_fortyFiveMatches_scrollingTheFilteredThreadReachesThemAll() async throws {
        let (sut, service) = try makeSUT()
        service.searchResult = .success(try page(0..<20, next: "c20"))
        service.searchWithCursorResults = [.success(try page(20..<40, next: "c40")), .success(try page(40..<45))]

        await sut.searchMessages(query: "bonjour")
        XCTAssertEqual(sut.searchResults.count, 20)
        await scrollUp(sut)
        XCTAssertEqual(sut.searchResults.count, 40)
        await scrollUp(sut)

        XCTAssertEqual(sut.searchResults.map(\.id), (0..<45).map(id))
        XCTAssertFalse(sut.searchHasMore)
        let shown = await MessageStoreObservationHelper.awaitMessagesCount(equals: 45, in: sut)
        XCTAssertTrue(shown, "les 45 bulles sont dans le fil filtré")
        XCTAssertEqual(service.listBeforeCallCount, 0, "le fil filtré ne pagine pas l'historique ordinaire")
        await scrollUp(sut)
        XCTAssertEqual(service.searchWithCursorCallCount, 2, "après le dernier résultat, plus rien ne part")
    }

    func test_aFailedPage_keepsWhatIsShown_andIsAskedAgain() async throws {
        let (sut, service) = try makeSUT()
        service.searchResult = .success(try page(0..<20, next: "c20"))
        service.searchWithCursorResults = [.failure(URLError(.notConnectedToInternet)), .success(try page(20..<25))]
        await sut.searchMessages(query: "bonjour")

        await sut.loadMoreSearchResults()
        XCTAssertEqual(sut.searchResults.count, 20)
        XCTAssertTrue(sut.searchHasMore)
        XCTAssertFalse(sut.isSearching)

        await sut.loadMoreSearchResults()
        XCTAssertEqual(sut.searchResults.count, 25)
        XCTAssertEqual(service.lastSearchWithCursorCursor, "c20", "la page ratée se redemande")
    }

    // MARK: - Pages vides

    func test_anEmptyFirstPageWithACursor_walksToTheResult_andSaysItSearches() async throws {
        let (sut, service) = try makeSUT()
        service.searchResult = .success(try page(next: "c1"))
        service.searchWithCursorResults = [.success(try page(0..<1))]
        var searching: [Bool] = []
        service.onSearchWithCursor = { searching.append(sut.isSearching) }

        await sut.searchMessages(query: "bonjour")

        XCTAssertEqual(sut.searchResults.map(\.id), [id(0)])
        XCTAssertEqual(searching, [true], "tant qu'il cherche, il ne dit pas « aucun résultat »")
        XCTAssertFalse(sut.isSearching)
    }

    func test_nineEmptyPages_stopAtEightRequests_andOfferTheRest() async throws {
        let (sut, service) = try makeSUT()
        service.searchResult = .success(try page(next: "c1"))
        service.searchWithCursorResults = try (2...9).map { .success(try page(next: "c\($0)")) }

        await sut.searchMessages(query: "bonjour")

        XCTAssertEqual(service.searchCallCount + service.searchWithCursorCallCount, 8)
        XCTAssertTrue(sut.searchResults.isEmpty)
        XCTAssertTrue(sut.searchHasMore)

        service.searchWithCursorResults = [.success(try page(0..<1))]
        await sut.loadMoreSearchResults()

        XCTAssertEqual(service.lastSearchWithCursorCursor, "c8", "la suite reprend où la marche s'est arrêtée")
        let shown = await MessageStoreObservationHelper.awaitMessagesCount(equals: 1, in: sut)
        XCTAssertTrue(shown, "un résultat trouvé au geste filtre le fil")
    }

    // MARK: - Requête changée en route

    func test_aQueryChangedMeanwhile_neverShowsTheOldResults() async throws {
        let (sut, service) = try makeSUT()
        service.searchResult = .success(try page(next: "c1"))
        service.searchWithCursorResults = [.success(try page(0..<3, next: "c3"))]
        let newer = try page(30..<31)
        service.onSearchWithCursor = {
            service.onSearchWithCursor = nil
            service.searchResult = .success(newer)
            await sut.searchMessages(query: "bonsoir")
        }

        await sut.searchMessages(query: "bonjour")

        XCTAssertEqual(sut.currentSearchQuery, "bonsoir")
        XCTAssertEqual(sut.searchResults.map(\.id), [id(30)])
        XCTAssertFalse(sut.searchHasMore)
        XCTAssertFalse(sut.isSearching)
    }

    func test_aSearchClosedMeanwhile_staysClosed() async throws {
        let (sut, service) = try makeSUT()
        service.searchResult = .success(try page(0..<20, next: "c20"))
        service.searchWithCursorResults = [.success(try page(20..<40, next: "c40"))]
        await sut.searchMessages(query: "bonjour")
        service.onSearchWithCursor = { await sut.endSearch() }

        await sut.loadMoreSearchResults()

        XCTAssertNil(sut.currentSearchQuery)
        XCTAssertTrue(sut.searchResults.isEmpty)
        XCTAssertFalse(sut.searchHasMore)
        XCTAssertFalse(sut.isSearching)
        XCTAssertEqual(sut.messageStore.windowMode, .latest)
    }

    // MARK: - Ce que dit le bandeau

    func test_theBanner_neverSaysNothingFound_whileThereIsMore() {
        let unfinished = ConversationSearchBannerState(count: 0, isSearching: false, hasMore: true)
        XCTAssertNil(unfinished.announcement)
        XCTAssertTrue(unfinished.offersFurther)
        XCTAssertEqual(ConversationSearchBannerState(count: 0, isSearching: true, hasMore: true).announcement, .searching)
        XCTAssertFalse(ConversationSearchBannerState(count: 20, isSearching: true, hasMore: true).offersFurther)
        XCTAssertEqual(ConversationSearchBannerState(count: 0, isSearching: false, hasMore: false).announcement, .nothingFound)
        let last = ConversationSearchBannerState(count: 45, isSearching: false, hasMore: false)
        XCTAssertEqual(last.announcement, .found(45))
        XCTAssertFalse(last.offersFurther)
    }
}
