import XCTest
@testable import Meeshy
import MeeshySDK

/// The root comments of a post, a reel or a story load through the one thread
/// model (#13133): cache first, then the first page, then the next pages from
/// the cursor, and the hunt of a notified root. A story asks for pages of 50,
/// a post or a reel for pages of 20.
@MainActor
final class CommentThreadViewModelRootsTests: XCTestCase {

    private final class Store {
        var cached: [String: CacheResult<[FeedComment]>] = [:]
        /// What the disk still holds past the TTL — read only on `.expired`.
        var onDisk: [String: [FeedComment]] = [:]
        var saved: [String: [FeedComment]] = [:]
        var onLoad: () -> Void = {}
    }

    private func makeSUT(
        _ entity: CommentThreadEntity, embedded: [FeedComment] = []
    ) -> (CommentThreadViewModel, MockPostService, Store) {
        let mock = MockPostService()
        let store = Store()
        let sut = CommentThreadViewModel(
            entity: entity, embedded: embedded, postService: mock, preferredLanguages: { ["fr"] },
            store: CommentThreadStore(
                load: { key in store.onLoad(); return store.cached[key] ?? .empty },
                save: { key, comments in store.saved[key] = comments },
                loadIgnoringExpiry: { store.onDisk[$0] }))
        return (sut, mock, store)
    }

    /// Dated like the rows `page` serves: a row carries the time the server gave it, never the clock of the test.
    private static func comment(_ id: String, replies: Int = 0) -> FeedComment {
        FeedComment(id: id, author: "bob", content: "c-\(id)",
                    timestamp: Date(timeIntervalSince1970: 1_767_225_600), replies: replies)
    }

    private static func page(_ ids: [String], hasMore: Bool = false, cursor: String? = nil)
        -> Result<PaginatedAPIResponse<[APIPostComment]>, Error> {
        let pagination = cursor.map { "{\"nextCursor\":\"\($0)\",\"hasMore\":\(hasMore),\"limit\":20}" } ?? "null"
        let data = ids.map {
            "{\"id\":\"\($0)\",\"content\":\"c-\($0)\",\"createdAt\":\"2026-01-01T00:00:00.000Z\",\"author\":{\"id\":\"a1\",\"username\":\"alice\"}}"
        }.joined(separator: ",")
        return .success(JSONStub.decode("""
        {"success":true,"data":[\(data)],"pagination":\(pagination),"error":null}
        """))
    }

    /// `c1` is the newest row of a thread, `c2` one minute older, and so on: the order the gateway serves.
    private static func row(_ number: Int, replies: Int = 0) -> FeedComment {
        FeedComment(id: "c\(number)", author: "bob", content: "c-\(number)", timestamp: date(number), replies: replies)
    }

    private static func date(_ number: Int) -> Date {
        Date(timeIntervalSince1970: 1_767_225_600 - Double(number) * 60)
    }

    /// The rows `numbers` as the gateway serves them; `cursor` leads to the rest, none closes the thread.
    private static func numbered(_ numbers: [Int], cursor: String? = nil)
        -> Result<PaginatedAPIResponse<[APIPostComment]>, Error> {
        let clock = ISO8601DateFormatter()
        let data = numbers.map {
            "{\"id\":\"c\($0)\",\"content\":\"c-\($0)\",\"createdAt\":\"\(clock.string(from: date($0)))\","
                + "\"author\":{\"id\":\"a1\",\"username\":\"alice\"}}"
        }.joined(separator: ",")
        let next = cursor.map { "\"\($0)\"" } ?? "null"
        return .success(JSONStub.decode("""
        {"success":true,"data":[\(data)],"pagination":{"limit":20,"hasMore":\(cursor != nil),"nextCursor":\(next)},"error":null}
        """))
    }

    private static func ids(_ numbers: ClosedRange<Int>) -> [String] { numbers.map { "c\($0)" } }

    private struct Offline: Error {}

    // MARK: - Cache first

    func test_loadRoots_freshCache_servesItWithoutTheNetwork_andSeedsTheLikes() async {
        let (sut, mock, store) = makeSUT(.post("p1"))
        store.cached["post-p1"] = .fresh([Self.comment("c1"), Self.comment("c2")], age: 1)
        var seeded: [String] = []
        sut.onRootsLoaded = { seeded += $0.map(\.id) }

        let outcome = await sut.loadRoots()

        XCTAssertEqual(outcome, .cache)
        XCTAssertEqual(sut.roots.map(\.id), ["c1", "c2"])
        XCTAssertEqual(mock.getCommentsCallCount, 0)
        XCTAssertNil(sut.rootsHasMore, "nothing was asked: the next page is unknown, never refused")
        XCTAssertEqual(seeded, ["c1", "c2"])
    }

    func test_loadRoots_freshCache_withAServerTotal_knowsWhetherMoreExist() async {
        let (sut, _, store) = makeSUT(.post("p1"))
        store.cached["post-p1"] = .fresh([Self.comment("c1", replies: 2)], age: 1)

        await sut.loadRoots(serverTotal: 4)

        XCTAssertEqual(sut.knownTotal, 3)
        XCTAssertEqual(sut.rootsHasMore, true)
    }

    /// The card that opens the thread may be older than the notified comment: its count never closes the search.
    func test_loadRoots_freshCache_aSmallerServerTotal_provesNoEnd() async {
        let (sut, mock, store) = makeSUT(.post("p1"))
        store.cached["post-p1"] = .fresh([Self.row(2)], age: 1)
        mock.getCommentsResult = Self.numbered([1, 2])

        await sut.loadRoots(serverTotal: 1)
        XCTAssertNil(sut.rootsHasMore)

        let found = await sut.loadRootsUntilPresent(["c1"])
        XCTAssertTrue(found)
        XCTAssertEqual(sut.roots.map(\.id), Self.ids(1...2))
    }

    /// The thread was empty two minutes ago, and somebody commented since: an empty list has no button to ask with.
    func test_loadRoots_freshCacheOfNothing_underAServerTotal_readsTheFirstPage() async {
        let (sut, mock, store) = makeSUT(.post("p1"))
        store.cached["post-p1"] = .fresh([], age: 1)
        mock.getCommentsResult = Self.numbered([1])

        let outcome = await sut.loadRoots(serverTotal: 1)

        XCTAssertEqual(outcome, .network)
        XCTAssertEqual(sut.roots.map(\.id), ["c1"])
        XCTAssertEqual(mock.getCommentsCallCount, 1)

        let (still, unasked, kept) = makeSUT(.post("p2"))
        kept.cached["post-p2"] = .fresh([], age: 1)
        await still.loadRoots(serverTotal: 0)
        XCTAssertEqual(unasked.getCommentsCallCount, 0, "nothing announced: the cache is the answer")
    }

    /// The total may count rows this reader is not served: a thread read to its end does not offer more on return.
    func test_loadRoots_againOverAThreadReadToItsEnd_offersNothing() async {
        let (sut, mock, store) = makeSUT(.post("p1"))
        mock.getCommentsResult = Self.numbered([1, 2])
        await sut.loadRoots(serverTotal: 5)
        store.cached["post-p1"] = .fresh(store.saved["post-p1"] ?? [], age: 1)

        await sut.loadRoots(serverTotal: 5)

        XCTAssertEqual(sut.rootsHasMore, false)
    }

    func test_loadRoots_staleCache_servesIt_thenMergesTheFirstPage_keepingLocalRows() async {
        let (sut, mock, store) = makeSUT(.post("p1"))
        store.cached["post-p1"] = .stale([Self.comment("c1")], age: 99)
        mock.getCommentsResult = Self.page(["c1", "c2"], hasMore: true, cursor: "k1")
        sut.roots = [Self.comment("cmid_local")]

        let outcome = await sut.loadRoots()

        XCTAssertEqual(outcome, .network)
        XCTAssertEqual(sut.roots.map(\.id), ["cmid_local", "c1", "c2"])
        XCTAssertNil(mock.lastGetCommentsCursor)
        XCTAssertEqual(sut.rootsHasMore, true)
        XCTAssertEqual(store.saved["post-p1"]?.map(\.id), ["c1", "c2"], "an optimistic row is never persisted")
        XCTAssertFalse(sut.isLoadingRoots)
    }

    func test_loadRoots_aStaleRowTheFirstPageNoLongerServes_doesNotSurviveIt() async {
        let (sut, mock, store) = makeSUT(.story("s1"))
        store.cached["post-s1"] = .stale([Self.comment("c1"), Self.comment("gone")], age: 99)
        mock.getCommentsResult = Self.page(["c1", "c2"])

        await sut.loadRoots()

        XCTAssertEqual(sut.roots.map(\.id), ["c1", "c2"])
        XCTAssertEqual(store.saved["post-s1"]?.map(\.id), ["c1", "c2"])
    }

    func test_loadRoots_aStaleRowOlderThanTheFirstPage_staysForTheNextPages() async {
        let (sut, mock, store) = makeSUT(.post("p1"))
        let older = FeedComment(id: "deep", author: "bob", content: "c-deep",
                                timestamp: Date(timeIntervalSince1970: 1_700_000_000))
        store.cached["post-p1"] = .stale([Self.comment("c1"), Self.comment("gone"), older], age: 99)
        mock.getCommentsResult = Self.page(["c1"], hasMore: true, cursor: "k1")

        await sut.loadRoots()

        XCTAssertEqual(sut.roots.map(\.id), ["c1", "deep"],
                       "a cached row the first page does not reach is not gone: only a row inside its span is")
    }

    // MARK: - Expired cache (#18938)

    /// Comments of a post seen two hours ago: the 1 h TTL has passed, the rows
    /// are still on disk. They are on screen before the network is even asked,
    /// with no loading state over them, then the first page merges over them.
    func test_loadRoots_expiredCache_paintsTheDiskRowsBeforeTheNetworkAnswers() async {
        let (sut, mock, store) = makeSUT(.post("p1"))
        store.cached["post-p1"] = .expired
        store.onDisk["post-p1"] = [Self.comment("c1"), Self.comment("c2")]
        mock.getCommentsResult = Self.page(["c1", "c2", "c3"])
        var shownBeforeTheNetwork: [String]?
        var networkCallsWhenShown: Int?
        var loadingOverTheRows: Bool?
        sut.onRootsLoaded = { _ in
            guard shownBeforeTheNetwork == nil else { return }
            shownBeforeTheNetwork = sut.roots.map(\.id)
            networkCallsWhenShown = mock.getCommentsCallCount
            loadingOverTheRows = sut.isLoadingRoots && sut.roots.isEmpty
        }

        let outcome = await sut.loadRoots()

        XCTAssertEqual(shownBeforeTheNetwork, ["c1", "c2"], "the disk rows are painted, not only the embedded ones")
        XCTAssertEqual(networkCallsWhenShown, 0, "painted before the network was asked")
        XCTAssertEqual(loadingOverTheRows, false, "no loading state over rows already on screen")
        XCTAssertEqual(outcome, .network, "an expired cache is still revalidated")
        XCTAssertEqual(sut.roots.map(\.id), ["c1", "c2", "c3"])
        XCTAssertEqual(store.saved["post-p1"]?.map(\.id), ["c1", "c2", "c3"])
    }

    func test_loadRoots_expiredCacheOffline_keepsTheDiskRows() async {
        let (sut, mock, store) = makeSUT(.post("p1"), embedded: [Self.comment("e1")])
        store.cached["post-p1"] = .expired
        store.onDisk["post-p1"] = [Self.comment("c1"), Self.comment("c2")]
        mock.getCommentsResult = .failure(Offline())

        let outcome = await sut.loadRoots()

        XCTAssertEqual(outcome, .failed)
        XCTAssertEqual(sut.roots.map(\.id), ["e1", "c1", "c2"], "offline, the thread is the disk, never an empty sheet")
    }

    func test_loadRoots_expiredCacheWithNothingOnDisk_loadsTheFirstPage() async {
        let (sut, mock, store) = makeSUT(.reel("r1"))
        store.cached["post-r1"] = .expired
        mock.getCommentsResult = Self.page(["c1"])

        let outcome = await sut.loadRoots()

        XCTAssertEqual(outcome, .network)
        XCTAssertEqual(sut.roots.map(\.id), ["c1"])
    }

    /// #26059 — un écran quitté annule sa page : ce n'est ni une panne à dire, ni la fin de la liste.
    func test_loadMoreRoots_cancelled_isNotAFailure_andKeepsThePagination() async {
        let (sut, mock, _) = makeSUT(.post("p1"))
        mock.getCommentsResult = .failure(CancellationError())

        let outcome = await sut.loadMoreRoots()

        XCTAssertEqual(outcome, .skipped)
        XCTAssertNotEqual(sut.rootsHasMore, false)
    }

    func test_loadRoots_pageSize_isFiftyForAStory_andTwentyForAPostOrAReel() async {
        for (entity, size) in [(CommentThreadEntity.story("s1"), 50), (.post("p1"), 20), (.reel("r1"), 20)] {
            let (sut, mock, _) = makeSUT(entity)
            mock.getCommentsResult = Self.page(["c1"])
            await sut.loadRoots()
            XCTAssertEqual(mock.lastGetCommentsLimit, size)
            XCTAssertEqual(mock.lastGetCommentsPostId, entity.id)
        }
    }

    func test_loadRoots_networkFailure_keepsWhatIsShown() async {
        let (sut, mock, store) = makeSUT(.post("p1"), embedded: [Self.comment("e1")])
        store.cached["post-p1"] = .stale([Self.comment("c1")], age: 99)
        mock.getCommentsResult = .failure(Offline())

        let outcome = await sut.loadRoots()

        XCTAssertEqual(outcome, .failed)
        XCTAssertEqual(sut.roots.map(\.id), ["e1", "c1"])
    }

    /// Offline over a copy that is only the beginning: the rest stays offered, so the reader can ask again.
    func test_loadRoots_networkFailure_withAServerTotal_offersTheRest() async {
        let (sut, mock, store) = makeSUT(.post("p1"))
        store.cached["post-p1"] = .stale([Self.row(1), Self.row(2)], age: 99)
        mock.getCommentsResult = .failure(Offline())

        await sut.loadRoots(serverTotal: 3)
        XCTAssertEqual(sut.rootsHasMore, true)

        mock.getCommentsResult = Self.numbered([1, 2, 3])
        await sut.loadMoreRoots()
        XCTAssertEqual(sut.roots.map(\.id), Self.ids(1...3))
        XCTAssertEqual(sut.rootsHasMore, false)
    }

    func test_loadRoots_droppedWhenTheSurfaceMovedToAnotherEntity() async {
        let (sut, mock, store) = makeSUT(.story("s1"))
        mock.getCommentsResult = Self.page(["old"])
        store.onLoad = { sut.reset(to: .story("s2")) }

        let outcome = await sut.loadRoots()

        XCTAssertEqual(outcome, .skipped)
        XCTAssertTrue(sut.roots.isEmpty)
        XCTAssertFalse(sut.isLoadingRoots)
    }

    // MARK: - Next pages

    func test_loadMoreRoots_appendsFromTheCursor_withoutDuplicates() async {
        let (sut, mock, _) = makeSUT(.post("p1"))
        mock.getCommentsResultsQueue = [Self.page(["c1", "c2"], hasMore: true, cursor: "k1"), Self.page(["c2", "c3"])]
        await sut.loadRoots()

        await sut.loadMoreRoots()

        XCTAssertEqual(sut.roots.map(\.id), ["c1", "c2", "c3"])
        XCTAssertEqual(mock.lastGetCommentsCursor, "k1")
        XCTAssertEqual(sut.rootsHasMore, false)
    }

    /// A fresh cache knows no cursor: the first page only brings back what is shown, so the reading goes on to the next.
    func test_loadMoreRoots_afterAFreshCache_goesPastThePageAlreadyShown() async {
        let (sut, mock, store) = makeSUT(.post("p1"))
        store.cached["post-p1"] = .fresh((1...20).map { Self.row($0) }, age: 1)
        mock.getCommentsResultsQueue = [Self.numbered(Array(1...20), cursor: "k20"),
                                        Self.numbered(Array(21...40), cursor: "k40")]
        await sut.loadRoots(serverTotal: 45)
        XCTAssertEqual(sut.nextRootsPage, .offered, "the served total says there is more: the rest is offered at once")

        let outcome = await sut.loadMoreRoots()

        XCTAssertEqual(outcome, .network)
        XCTAssertEqual(sut.roots.map(\.id), Self.ids(1...40), "one press adds rows")
        XCTAssertEqual(mock.getCommentsCallCount, 2)
        XCTAssertEqual(mock.lastGetCommentsCursor, "k20")
        XCTAssertEqual(sut.rootsNextCursor, "k40")
        XCTAssertEqual(store.saved["post-p1"]?.map(\.id), Self.ids(1...40))
    }

    /// The button exists only over rows whose rest was announced, and shows its ring while the page travels.
    func test_nextRootsPage_saysWhatStandsUnderTheLastRow() async {
        let (sut, mock, _) = makeSUT(.post("p1"))
        XCTAssertEqual(sut.nextRootsPage, .none)
        mock.getCommentsResultsQueue = [Self.numbered([1], cursor: "k1"), Self.numbered([2])]
        await sut.loadRoots()
        XCTAssertEqual(sut.nextRootsPage, .offered)
        var whileTravelling = CommentsNextPage.none
        mock.duringGetComments = { whileTravelling = sut.nextRootsPage }

        await sut.loadMoreRoots()

        XCTAssertEqual(whileTravelling, .loading)
        XCTAssertEqual(sut.nextRootsPage, .none)
    }

    func test_loadMoreRoots_afterAFreshCache_aFirstPageThatAddsRows_isEnough() async {
        let (sut, mock, store) = makeSUT(.post("p1"))
        store.cached["post-p1"] = .fresh([Self.row(2)], age: 1)
        mock.getCommentsResult = Self.numbered([1, 2, 3], cursor: "k3")
        await sut.loadRoots()

        await sut.loadMoreRoots()

        XCTAssertEqual(mock.getCommentsCallCount, 1)
        XCTAssertNil(mock.lastGetCommentsCursor)
        XCTAssertEqual(sut.roots.map(\.id), Self.ids(1...3))
        XCTAssertEqual(sut.rootsNextCursor, "k3")
    }

    func test_loadMoreRoots_theLastPageAlreadyShown_endsThePagination() async {
        let (sut, mock, store) = makeSUT(.post("p1"))
        store.cached["post-p1"] = .fresh([Self.row(1), Self.row(2)], age: 1)
        mock.getCommentsResult = Self.numbered([1, 2])
        await sut.loadRoots(serverTotal: 9)

        await sut.loadMoreRoots()

        XCTAssertEqual(mock.getCommentsCallCount, 1)
        XCTAssertEqual(sut.rootsHasMore, false, "nothing further: the button leaves instead of asking in circles")
    }

    /// A gateway that would answer every cursor with the same page never makes the client spin.
    func test_loadMoreRoots_aCursorThatDoesNotMove_stopsTheReading() async {
        let (sut, mock, store) = makeSUT(.post("p1"))
        store.cached["post-p1"] = .fresh((1...20).map { Self.row($0) }, age: 1)
        mock.getCommentsResult = Self.numbered(Array(1...20), cursor: "k20")
        await sut.loadRoots(serverTotal: 45)

        await sut.loadMoreRoots()

        XCTAssertEqual(mock.getCommentsCallCount, 2)
        XCTAssertEqual(sut.roots.map(\.id), Self.ids(1...20))
    }

    /// "There is more" without a cursor leads nowhere: the rest is not offered, and nothing shown leaves.
    func test_loadMoreRoots_moreAnnouncedWithoutACursor_offersNothing_andKeepsTheRows() async {
        let (sut, mock, store) = makeSUT(.post("p1"))
        store.cached["post-p1"] = .fresh([Self.row(1), Self.row(9)], age: 1)
        mock.getCommentsResult = .success(JSONStub.decode("""
        {"success":true,"data":[{"id":"c1","content":"c-1","createdAt":"2025-12-31T23:59:00Z","author":{"id":"a1","username":"alice"}}],
         "pagination":{"limit":20,"hasMore":true,"nextCursor":null},"error":null}
        """))
        await sut.loadRoots(serverTotal: 9)

        await sut.loadMoreRoots()

        XCTAssertEqual(mock.getCommentsCallCount, 1)
        XCTAssertEqual(sut.rootsHasMore, false)
        XCTAssertEqual(sut.roots.map(\.id), ["c1", "c9"])
    }

    func test_loadMoreRoots_theNetworkDropsOnTheWay_keepsEveryRowInOrder() async {
        let (sut, mock, store) = makeSUT(.post("p1"))
        store.cached["post-p1"] = .fresh((1...40).map { Self.row($0) }, age: 1)
        mock.getCommentsResultsQueue = [Self.numbered(Array(1...20), cursor: "k20"), .failure(Offline())]
        await sut.loadRoots(serverTotal: 60)

        let outcome = await sut.loadMoreRoots()

        XCTAssertEqual(outcome, .failed)
        XCTAssertEqual(sut.roots.map(\.id), Self.ids(1...40))
    }

    /// Three pages kept on disk, then « Charger plus »: every page read finds its place, and the press ends on new rows.
    func test_loadMoreRoots_overAStaleCacheOfThreePages_keepsTheOrder_untilNewRowsArrive() async {
        let (sut, mock, store) = makeSUT(.post("p1"))
        store.cached["post-p1"] = .stale((1...60).map { Self.row($0) }, age: 300)
        mock.getCommentsResultsQueue = [Self.numbered(Array(1...20), cursor: "k20"),
                                        Self.numbered(Array(21...40), cursor: "k40"),
                                        Self.numbered(Array(41...60), cursor: "k60"),
                                        Self.numbered(Array(61...70))]
        await sut.loadRoots()
        XCTAssertEqual(sut.roots.map(\.id), Self.ids(1...60))

        await sut.loadMoreRoots()

        XCTAssertEqual(sut.roots.map(\.id), Self.ids(1...70))
        XCTAssertEqual(mock.getCommentsCallCount, 4)
        XCTAssertEqual(mock.lastGetCommentsCursor, "k60")
        XCTAssertEqual(sut.rootsHasMore, false)
    }

    /// Deleted while the copy slept, wherever the row sat: the page that covers its place takes it away.
    func test_loadMoreRoots_aCachedRowDeletedMeanwhile_leavesWithThePageThatCoversIt() async {
        let (sut, mock, store) = makeSUT(.post("p1"))
        store.cached["post-p1"] = .stale((1...6).map { Self.row($0) }, age: 300)
        mock.getCommentsResultsQueue = [Self.numbered([1, 2], cursor: "k2"), Self.numbered([4, 5, 7], cursor: "k7")]
        await sut.loadRoots()
        XCTAssertEqual(sut.roots.map(\.id), Self.ids(1...6), "the first page says nothing of the rows beyond it")

        await sut.loadMoreRoots()

        XCTAssertEqual(sut.roots.map(\.id), ["c1", "c2", "c4", "c5", "c7"])
    }

    // MARK: - The first page read again (a socket reconnect)

    func test_refreshFirstRootsPage_afterTwoPages_keepsTheOrder_andTheNextPageAdds() async {
        let (sut, mock, _) = makeSUT(.post("p1"))
        mock.getCommentsResultsQueue = [Self.numbered(Array(1...20), cursor: "k20"),
                                        Self.numbered(Array(21...40), cursor: "k40"),
                                        Self.numbered(Array(1...20), cursor: "k20"),
                                        Self.numbered(Array(41...45))]
        await sut.loadRoots()
        await sut.loadMoreRoots()

        await sut.refreshFirstRootsPage()

        XCTAssertEqual(sut.roots.map(\.id), Self.ids(1...40))
        XCTAssertEqual(sut.rootsHasMore, true)

        await sut.loadMoreRoots()

        XCTAssertEqual(sut.roots.map(\.id), Self.ids(1...45))
        XCTAssertEqual(mock.lastGetCommentsCursor, "k40", "the rows already read are not asked again")
        XCTAssertEqual(mock.getCommentsCallCount, 4)
    }

    func test_refreshFirstRootsPage_onAThreadReadToItsEnd_offersNothingMore() async {
        let (sut, mock, _) = makeSUT(.post("p1"))
        mock.getCommentsResultsQueue = [Self.numbered(Array(1...20), cursor: "k20"), Self.numbered(Array(21...25)),
                                        Self.numbered(Array(1...20), cursor: "k20")]
        await sut.loadRoots()
        await sut.loadMoreRoots()

        await sut.refreshFirstRootsPage()

        XCTAssertEqual(sut.roots.map(\.id), Self.ids(1...25))
        XCTAssertEqual(sut.rootsHasMore, false)
    }

    /// More than a page arrived while the socket was down: the gap is read before anything older.
    func test_refreshFirstRootsPage_whenNothingShownIsServed_readsTheGapNext() async {
        let (sut, mock, _) = makeSUT(.post("p1"))
        mock.getCommentsResultsQueue = [Self.numbered(Array(51...70), cursor: "k70"),
                                        Self.numbered(Array(1...20), cursor: "k20"),
                                        Self.numbered(Array(21...40), cursor: "k40"),
                                        Self.numbered(Array(41...60), cursor: "k60")]
        await sut.loadRoots()

        await sut.refreshFirstRootsPage()
        XCTAssertEqual(sut.roots.map(\.id), Self.ids(1...20) + Self.ids(51...70))

        await sut.loadMoreRoots()
        XCTAssertEqual(mock.lastGetCommentsCursor, "k20")
        XCTAssertEqual(sut.roots.map(\.id), Self.ids(1...40) + Self.ids(51...70))

        await sut.loadMoreRoots()
        XCTAssertEqual(sut.roots.map(\.id), Self.ids(1...70))
    }

    func test_refreshFirstRootsPage_aRowDeletedMeanwhile_leaves_theDeeperOnesStay() async {
        let (sut, mock, _) = makeSUT(.post("p1"))
        mock.getCommentsResultsQueue = [Self.numbered([1, 2, 3], cursor: "k3"), Self.numbered([4, 5]),
                                        Self.numbered([1, 3, 4], cursor: "k4")]
        await sut.loadRoots()
        await sut.loadMoreRoots()

        await sut.refreshFirstRootsPage()

        XCTAssertEqual(sut.roots.map(\.id), ["c1", "c3", "c4", "c5"])
    }

    /// Only what this device knows alone leads the list: a send in flight, then the echo that landed meanwhile.
    func test_refreshFirstRootsPage_theRowsOnlyThisDeviceKnows_stayInFront() async {
        let (sut, mock, store) = makeSUT(.post("p1"))
        mock.getCommentsResultsQueue = [Self.numbered([2, 3], cursor: "k3"), Self.numbered([4, 5]),
                                        Self.numbered([2, 3], cursor: "k3")]
        await sut.loadRoots()
        await sut.loadMoreRoots()
        sut.insertOptimistic(FeedComment(id: "cmid_1", author: "me", content: "en vol", timestamp: .distantPast))
        mock.duringGetComments = { sut.applyEcho(Self.row(1), clientMutationId: nil, at: .last) }

        await sut.refreshFirstRootsPage()

        XCTAssertEqual(sut.roots.map(\.id), ["cmid_1"] + Self.ids(1...5))
        XCTAssertEqual(store.saved["post-p1"]?.map(\.id), Self.ids(1...5))
    }

    /// The comment that arrives between the reconnect and the page read again says nothing of those the cut hid: the
    /// gap under it is read next, never skipped.
    func test_refreshFirstRootsPage_anEchoBeforeThePage_doesNotHideTheGap() async {
        let (sut, mock, _) = makeSUT(.post("p1"))
        mock.getCommentsResultsQueue = [Self.numbered(Array(51...70), cursor: "k70"),
                                        Self.numbered(Array(1...20), cursor: "k20"),
                                        Self.numbered(Array(21...40), cursor: "k40")]
        await sut.loadRoots()
        sut.applyEcho(Self.row(1), clientMutationId: nil)

        await sut.refreshFirstRootsPage()
        await sut.loadMoreRoots()

        XCTAssertEqual(mock.lastGetCommentsCursor, "k20")
        XCTAssertEqual(sut.roots.map(\.id), Self.ids(1...40) + Self.ids(51...70))
    }

    /// A page that says nothing of what follows it takes nothing away beyond its last row.
    func test_refreshFirstRootsPage_aPageWithoutPagination_keepsTheDeeperRows() async {
        let (sut, mock, _) = makeSUT(.post("p1"))
        mock.getCommentsResultsQueue = [Self.numbered(Array(1...20), cursor: "k20"), Self.numbered(Array(21...25)),
                                        .success(JSONStub.decode("""
        {"success":true,"data":[{"id":"c1","content":"c-1","createdAt":"2025-12-31T23:59:00Z","author":{"id":"a1","username":"alice"}}]}
        """))]
        await sut.loadRoots()
        await sut.loadMoreRoots()

        await sut.refreshFirstRootsPage()

        XCTAssertEqual(sut.roots.map(\.id), Self.ids(1...25))
    }

    // MARK: - A page that does not come

    /// A lost network never closes the thread: the rest stays on offer, and the next press reads the page that failed.
    func test_loadMoreRoots_aFailedPage_staysOffered_andTheNextPressReadsIt() async {
        let (sut, mock, _) = makeSUT(.post("p1"))
        mock.getCommentsResultsQueue = [Self.numbered(Array(1...20), cursor: "k20"), .failure(Offline()),
                                        Self.numbered(Array(21...40), cursor: "k40")]
        await sut.loadRoots()

        let outcome = await sut.loadMoreRoots()
        XCTAssertEqual(outcome, .failed)
        XCTAssertEqual(sut.nextRootsPage, .offered)

        await sut.loadMoreRoots()
        XCTAssertEqual(mock.lastGetCommentsCursor, "k20")
        XCTAssertEqual(sut.roots.map(\.id), Self.ids(1...40))
    }

    func test_refreshFirstRootsPage_afterAFailedNextPage_offersItStill() async {
        let (sut, mock, _) = makeSUT(.post("p1"))
        mock.getCommentsResultsQueue = [Self.numbered(Array(1...20), cursor: "k20"), .failure(Offline()),
                                        Self.numbered(Array(1...20), cursor: "k20")]
        await sut.loadRoots()
        await sut.loadMoreRoots()

        await sut.refreshFirstRootsPage()

        XCTAssertEqual(sut.rootsHasMore, true)
        XCTAssertEqual(sut.rootsNextCursor, "k20")
    }

    /// The hunt of a notified comment asks a lost network once, not once per page it may read.
    func test_loadRootsUntilPresent_aFailedPage_stopsTheHunt() async {
        let (sut, mock, _) = makeSUT(.post("p1"))
        mock.getCommentsResultsQueue = [Self.numbered(Array(1...20), cursor: "k20")]
        mock.getCommentsResult = .failure(Offline())
        await sut.loadRoots()

        let found = await sut.loadRootsUntilPresent(["c99"])

        XCTAssertFalse(found)
        XCTAssertEqual(mock.getCommentsCallCount, 2)
        XCTAssertEqual(sut.nextRootsPage, .offered)
    }

    // MARK: - The most liked rows the feed embeds, however old

    func test_loadRoots_anEmbeddedRowOlderThanThePage_comesAfterIt() async {
        let (sut, mock, _) = makeSUT(.post("p1"), embedded: [Self.row(33), Self.row(2)])
        mock.getCommentsResultsQueue = [Self.numbered(Array(1...20), cursor: "k20"),
                                        Self.numbered(Array(21...40), cursor: "k40")]

        await sut.loadRoots()
        XCTAssertEqual(sut.roots.map(\.id), Self.ids(1...20) + ["c33"], "liked is not recent")

        await sut.loadMoreRoots()
        XCTAssertEqual(sut.roots.map(\.id), Self.ids(1...40))
    }

    func test_loadRoots_freshCache_anEmbeddedRowOlderThanIt_comesAfterIt() async {
        let (sut, mock, store) = makeSUT(.post("p1"), embedded: [Self.row(33)])
        store.cached["post-p1"] = .fresh((1...20).map { Self.row($0) }, age: 1)

        await sut.loadRoots(serverTotal: 40)

        XCTAssertEqual(sut.roots.map(\.id), Self.ids(1...20) + ["c33"])
        XCTAssertEqual(mock.getCommentsCallCount, 0)
    }

    /// The surface comes back while its thread is loaded: the rows the server confirmed keep their standing.
    func test_loadRoots_againOverTwoLoadedPages_keepsTheCursorOfTheSecond() async {
        let (sut, mock, store) = makeSUT(.post("p1"))
        mock.getCommentsResultsQueue = [Self.numbered(Array(1...20), cursor: "k20"),
                                        Self.numbered(Array(21...40), cursor: "k40"),
                                        Self.numbered(Array(41...50))]
        await sut.loadRoots()
        await sut.loadMoreRoots()
        store.cached["post-p1"] = .fresh(store.saved["post-p1"] ?? [], age: 1)

        await sut.loadRoots(serverTotal: 50)
        XCTAssertEqual(sut.rootsHasMore, true)
        await sut.loadMoreRoots()

        XCTAssertEqual(mock.lastGetCommentsCursor, "k40")
        XCTAssertEqual(sut.roots.map(\.id), Self.ids(1...50))
    }

    func test_aFailedNextPage_stopsThePagination() async {
        let (sut, mock, _) = makeSUT(.story("s1"))
        mock.getCommentsResult = .failure(Offline())

        await sut.loadMoreRoots()
        await sut.loadMoreRoots()

        XCTAssertEqual(sut.rootsHasMore, false)
        XCTAssertEqual(mock.getCommentsCallCount, 1)
    }

    func test_loadRootsUntilPresent_huntsThePagesUntilTheRootIsThere() async {
        let (sut, mock, _) = makeSUT(.post("p1"))
        mock.getCommentsResultsQueue = [Self.page(["a"], hasMore: true, cursor: "k1"),
                                        Self.page(["b"], hasMore: true, cursor: "k2"),
                                        Self.page(["target"], hasMore: true, cursor: "k3")]

        let found = await sut.loadRootsUntilPresent(["target"])

        XCTAssertTrue(found)
        XCTAssertEqual(mock.getCommentsCallCount, 3)
    }

    func test_loadRootsUntilPresent_anExhaustedListStops() async {
        let (sut, mock, _) = makeSUT(.post("p1"))
        mock.getCommentsResult = Self.page(["other"])

        let found = await sut.loadRootsUntilPresent(["missing"])

        XCTAssertFalse(found)
        XCTAssertEqual(mock.getCommentsCallCount, 1)
    }

    // MARK: - Reply previews

    func test_preloadReplyPreviews_onAPost_servesCachedThreads_andFetchesTheOthers() async {
        let (sut, mock, store) = makeSUT(.post("p1"))
        sut.roots = [Self.comment("c1", replies: 1), Self.comment("c2", replies: 1), Self.comment("c3")]
        store.cached["replies-c1"] = .stale([FeedComment(id: "r1", author: "a", content: "r", parentId: "c1")], age: 9)
        mock.getCommentRepliesResult = Self.page(["r2"])

        await sut.preloadReplyPreviews()

        XCTAssertEqual(sut.repliesFor("c1").map(\.id), ["r1"])
        XCTAssertEqual(sut.repliesFor("c2").map(\.id), ["r2"])
        XCTAssertEqual(mock.getCommentRepliesCallCount, 1, "a thread without replies is not asked")
    }

    func test_preloadReplyPreviews_onAStory_refetchesEveryThread() async {
        let (sut, mock, store) = makeSUT(.story("s1"))
        sut.roots = [Self.comment("c1", replies: 1)]
        store.cached["replies-c1"] = .fresh([], age: 1)
        mock.getCommentRepliesResult = Self.page(["r1"])

        await sut.preloadReplyPreviews()

        XCTAssertEqual(sut.repliesFor("c1").map(\.id), ["r1"])
    }

    /// The next page of a story reads none of the threads already shown, and an open one keeps the replies it holds.
    func test_preloadReplyPreviews_onlyUnread_onAStory_leavesTheShownThreads() async {
        let (sut, mock, _) = makeSUT(.story("s1"))
        sut.roots = [Self.comment("c1", replies: 2), Self.comment("c2", replies: 1)]
        sut.replies["c1"] = [Self.comment("r1"), Self.comment("r2")]
        mock.getCommentRepliesResult = Self.page(["r3"])

        await sut.preloadReplyPreviews(onlyUnread: true)

        XCTAssertEqual(mock.getCommentRepliesCallCount, 1)
        XCTAssertEqual(sut.repliesFor("c1").map(\.id), ["r1", "r2"])
        XCTAssertEqual(sut.repliesFor("c2").map(\.id), ["r3"])
    }

    // MARK: - Previews served with the page of roots (#26655)

    private static func servedComment(_ id: String, replyCount: Int = 0, preview: String? = nil) -> String {
        let served = preview.map { ",\"repliesPreview\":\($0)" } ?? ""
        return "{\"id\":\"\(id)\",\"content\":\"c-\(id)\",\"replyCount\":\(replyCount),\"createdAt\":\"2026-01-01T00:00:00.000Z\","
            + "\"author\":{\"id\":\"a1\",\"username\":\"alice\"}\(served)}"
    }

    private static func preview(_ ids: [String], cursor: String? = nil) -> String {
        let next = cursor.map { "\"\($0)\"" } ?? "null"
        let items = ids.map { servedComment($0) }.joined(separator: ",")
        return "{\"items\":[\(items)],\"hasMore\":\(cursor != nil),\"nextCursor\":\(next)}"
    }

    private static func servedPage(_ comments: [String]) -> Result<PaginatedAPIResponse<[APIPostComment]>, Error> {
        .success(JSONStub.decode("""
        {"success":true,"data":[\(comments.joined(separator: ","))],"pagination":null,"error":null}
        """))
    }

    func test_loadRoots_servedPreviews_showWithoutReadingAnyThread() async {
        let (sut, mock, store) = makeSUT(.post("p1"))
        var seeded: [String] = []
        sut.onRepliesLoaded = { seeded += $0.map(\.id) }
        mock.getCommentsResult = Self.servedPage([
            Self.servedComment("c1", replyCount: 1, preview: Self.preview(["r1"])),
            Self.servedComment("c2", replyCount: 9, preview: Self.preview(["r2", "r3"], cursor: "suite")),
            Self.servedComment("c3"),
        ])

        await sut.loadRoots()
        await sut.preloadReplyPreviews()

        XCTAssertEqual(mock.lastGetCommentsReplies, 2)
        XCTAssertEqual(mock.getCommentRepliesCallCount, 0, "the page of roots brought every preview")
        XCTAssertEqual(sut.repliesFor("c1").map(\.id), ["r1"])
        XCTAssertEqual(sut.repliesFor("c1").map(\.parentId), ["c1"])
        XCTAssertEqual(sut.repliesFor("c2").map(\.id), ["r2", "r3"])
        XCTAssertEqual(seeded, ["r1", "r2", "r3"])
        XCTAssertEqual(store.saved["replies-c1"]?.map(\.id), ["r1"])
    }

    func test_toggleThread_onAWholePreview_asksNothing_onAnUnfinishedOne_readsOnlyTheRest() async {
        let (sut, mock, _) = makeSUT(.post("p1"))
        mock.getCommentsResult = Self.servedPage([
            Self.servedComment("c1", replyCount: 1, preview: Self.preview(["r1"])),
            Self.servedComment("c2", replyCount: 4, preview: Self.preview(["r2", "r3"], cursor: "suite")),
        ])
        await sut.loadRoots()

        await sut.toggleThread("c1")
        XCTAssertEqual(mock.getCommentRepliesCallCount, 0)

        mock.getCommentRepliesResult = Self.page(["r4", "r5"])
        await sut.toggleThread("c2")
        XCTAssertEqual(mock.getCommentRepliesCallCount, 1)
        XCTAssertEqual(mock.lastGetCommentRepliesCursor, "suite")
        XCTAssertEqual(sut.repliesFor("c2").map(\.id), ["r2", "r3", "r4", "r5"])
        XCTAssertEqual(sut.repliesHasMore["c2"], false)

        await sut.toggleThread("c2")
        await sut.toggleThread("c2")
        XCTAssertEqual(mock.getCommentRepliesCallCount, 1, "a thread read to its end is not read again")
    }

    func test_toggleThread_offlineOnAnUnfinishedPreview_keepsItsRowsAndTheWayToTheRest() async {
        let (sut, mock, _) = makeSUT(.post("p1"))
        mock.getCommentsResult = Self.servedPage([
            Self.servedComment("c1", replyCount: 4, preview: Self.preview(["r1"], cursor: "suite")),
        ])
        await sut.loadRoots()
        mock.getCommentRepliesResult = .failure(Offline())

        await sut.toggleThread("c1")

        XCTAssertEqual(sut.repliesFor("c1").map(\.id), ["r1"])
        XCTAssertEqual(sut.repliesHasMore["c1"], true)
    }

    func test_preloadReplyPreviews_olderGateway_readsEachThreadOnce() async {
        let (sut, mock, _) = makeSUT(.post("p1"))
        mock.getCommentsResult = Self.servedPage([
            Self.servedComment("c1", replyCount: 1), Self.servedComment("c2", replyCount: 2), Self.servedComment("c3"),
        ])
        mock.getCommentRepliesResult = Self.page(["r1"])

        await sut.loadRoots()
        await sut.preloadReplyPreviews()

        XCTAssertEqual(mock.getCommentRepliesCallCount, 2)
        XCTAssertEqual(Set(sut.replies.keys), ["c1", "c2"])
    }

    /// An empty preview says "no reply you may read" (blocked authors): only a thread served WITHOUT one is read.
    func test_preloadReplyPreviews_servedEmpty_asksNothing_onlyTheMissingPreviewIsRead() async {
        for entity in [CommentThreadEntity.post("p1"), .story("s1")] {
            let (sut, mock, _) = makeSUT(entity)
            mock.getCommentsResult = Self.servedPage([
                Self.servedComment("c1", replyCount: 2, preview: Self.preview([])),
                Self.servedComment("c2", replyCount: 1),
            ])
            mock.getCommentRepliesResult = Self.page(["r2"])

            await sut.loadRoots()
            await sut.preloadReplyPreviews()

            XCTAssertEqual(mock.getCommentRepliesCallCount, 1)
            XCTAssertEqual(sut.repliesFor("c1").map(\.id), [])
            XCTAssertEqual(sut.repliesFor("c2").map(\.id), ["r2"])
        }
    }

    /// A cached copy is never final: the served preview replaces its beginning, the rest stays readable offline.
    func test_loadRoots_servedPreview_overACachedThread_replacesItsBeginning() async {
        let (sut, mock, store) = makeSUT(.post("p1"))
        store.cached["post-p1"] = .stale([Self.comment("c1", replies: 3)], age: 300)
        store.cached["replies-c1"] = .stale([
            FeedComment(id: "gone", author: "a", content: "r", timestamp: .distantPast, parentId: "c1"),
            FeedComment(id: "later", author: "a", content: "r", parentId: "c1"),
        ], age: 300)
        sut.roots = [Self.comment("c1", replies: 3)]
        await sut.restoreCachedReplies()
        XCTAssertEqual(sut.repliesFor("c1").map(\.id), ["gone", "later"])
        mock.getCommentsResult = Self.servedPage([
            Self.servedComment("c1", replyCount: 3, preview: Self.preview(["r1"], cursor: "suite")),
        ])

        await sut.loadRoots()

        XCTAssertEqual(sut.repliesFor("c1").map(\.id), ["r1", "later"])
        XCTAssertNil(store.saved["replies-c1"], "the beginning of a thread never overwrites a longer copy")
        XCTAssertEqual(mock.getCommentRepliesCallCount, 0)
    }

    func test_toggleThread_onACachedCopyShorterThanItsRoot_readsTheRest() async {
        let (sut, mock, store) = makeSUT(.post("p1"))
        sut.roots = [Self.comment("c1", replies: 2)]
        store.cached["replies-c1"] = .fresh([FeedComment(id: "r1", author: "a", content: "r", parentId: "c1")], age: 1)
        await sut.preloadReplyPreviews()
        XCTAssertEqual(mock.getCommentRepliesCallCount, 0)
        mock.getCommentRepliesResult = Self.page(["r1", "r2"])

        await sut.toggleThread("c1")

        XCTAssertEqual(sut.repliesFor("c1").map(\.id), ["r1", "r2"])
    }

    func test_preloadReplyPreviews_onAStory_servedWithTheRoots_refetchesNothing() async {
        let (sut, mock, _) = makeSUT(.story("s1"))
        mock.getCommentsResult = Self.servedPage([
            Self.servedComment("c1", replyCount: 1, preview: Self.preview(["r1"])),
        ])

        await sut.loadRoots()
        await sut.preloadReplyPreviews()

        XCTAssertEqual(mock.getCommentRepliesCallCount, 0)
        XCTAssertEqual(sut.repliesFor("c1").map(\.id), ["r1"])
    }

    // MARK: - The rows the feed card already carried (#26655)

    func test_loadRoots_nothingInCache_showsTheCarriedRowsWhileThePageArrives() async {
        let (sut, mock, _) = makeSUT(.post("p1"))
        mock.getCommentsResult = .failure(Offline())

        let outcome = await sut.loadRoots(carried: [Self.comment("e1"), Self.comment("e2")])

        XCTAssertEqual(outcome, .failed)
        XCTAssertEqual(sut.roots.map(\.id), ["e1", "e2"])
    }

    func test_loadRoots_aServedPage_dropsTheCarriedRowsItNoLongerServes() async {
        let (sut, mock, _) = makeSUT(.post("p1"))
        mock.getCommentsResult = Self.page(["e1", "c2"])

        await sut.loadRoots(carried: [Self.comment("e1"), Self.comment("deleted")])

        XCTAssertEqual(sut.roots.map(\.id), ["e1", "c2"])
        XCTAssertEqual(mock.getCommentsCallCount, 1)
    }

    // MARK: - The sheet's live rows

    func test_init_theEmbeddedRows_areTheTopLevelRootsAtOnce() {
        let reply = FeedComment(id: "r1", author: "a", content: "r", parentId: "e1")
        let (sut, _, _) = makeSUT(.post("p1"), embedded: [Self.comment("e1", replies: 1), reply])

        XCTAssertEqual(sut.topLevelRoots.map(\.id), ["e1"], "the sheet lists the embedded rows before any load")
        XCTAssertEqual(sut.knownTotal, 2)
        XCTAssertNil(sut.liveRoots)
    }

    func test_liveRoots_isNilUntilTheRootsAreTouched_andNilRestoresTheEmbeddedRows() {
        let (sut, _, _) = makeSUT(.post("p1"), embedded: [Self.comment("e1")])
        XCTAssertNil(sut.liveRoots)
        XCTAssertEqual(sut.roots.map(\.id), ["e1"])

        sut.liveRoots = [Self.comment("x")]
        XCTAssertEqual(sut.liveRoots?.map(\.id), ["x"])

        sut.liveRoots = nil
        XCTAssertNil(sut.liveRoots)
        XCTAssertEqual(sut.topLevelRoots.map(\.id), ["e1"])
    }
}
