import XCTest
@testable import Meeshy
import MeeshySDK

/// The comment session of the story being read (#13135): its thread, its
/// live count, the pulse that reopens the rail once the opening count is
/// reconciled, the reply target and the hearts — one owner, out of the view.
@MainActor
final class StoryCommentSessionTests: XCTestCase {

    private final class Fakes {
        var cached: [String: CacheResult<[FeedComment]>] = [:]
        var viewed: String? = "s1"
        var hearts: [(wasLiked: Bool, commentId: String, postId: String)] = []
        var heartDelivered = true
    }

    private func makeSUT(
        transport: CommentSendTransport = CommentSendTransport(publish: { _, _ in nil }, entrust: { _, _, _ in })
    ) -> (StoryCommentSession, MockPostService, Fakes) {
        let mock = MockPostService()
        let fakes = Fakes()
        let sut = StoryCommentSession(
            postService: mock,
            store: CommentThreadStore(load: { fakes.cached[$0] ?? .empty }, save: { _, _ in }),
            transport: transport,
            preferredLanguages: { ["fr"] },
            deliverHeart: { wasLiked, commentId, postId, _ in
                fakes.hearts.append((wasLiked, commentId, postId))
                return fakes.heartDelivered
            },
            staleZeroDwell: .zero)
        return (sut, mock, fakes)
    }

    private static func comment(_ id: String, replies: Int = 0, likes: Int = 0, parentId: String? = nil) -> FeedComment {
        FeedComment(id: id, author: "bob", authorId: "u2", content: "c-\(id)", timestamp: Date(),
                    likes: likes, replies: replies, parentId: parentId)
    }

    private static func page(_ ids: [(String, Int)]) -> PaginatedAPIResponse<[APIPostComment]> {
        let data = ids.map {
            "{\"id\":\"\($0.0)\",\"content\":\"c\",\"replyCount\":\($0.1),\"createdAt\":\"2026-01-01T00:00:00.000Z\",\"author\":{\"id\":\"a1\",\"username\":\"alice\"}}"
        }.joined(separator: ",")
        return JSONStub.decode("""
        {"success":true,"data":[\(data)],"pagination":null,"error":null}
        """)
    }

    /// `numbers` as the gateway serves them, `c1` the newest; `cursor` leads to the rest, none closes the thread.
    private static func numbered(_ numbers: ClosedRange<Int>, cursor: String? = nil) -> PaginatedAPIResponse<[APIPostComment]> {
        let clock = ISO8601DateFormatter()
        let data = numbers.map {
            "{\"id\":\"c\($0)\",\"content\":\"c\",\"createdAt\":\"\(clock.string(from: row($0).timestamp))\","
                + "\"author\":{\"id\":\"a1\",\"username\":\"alice\"}}"
        }.joined(separator: ",")
        let next = cursor.map { "\"\($0)\"" } ?? "null"
        return JSONStub.decode("""
        {"success":true,"data":[\(data)],"pagination":{"limit":50,"hasMore":\(cursor != nil),"nextCursor":\(next)},"error":null}
        """)
    }

    private static func row(_ number: Int) -> FeedComment {
        FeedComment(id: "c\(number)", author: "bob", authorId: "u2", content: "c",
                    timestamp: Date(timeIntervalSince1970: 1_767_225_600 - Double(number) * 60))
    }

    private func settle() async {
        for _ in 0..<20 { await Task.yield() }
        try? await Task.sleep(nanoseconds: 30_000_000)
    }

    // MARK: - Beginning a slide

    func test_begin_withoutStory_zeroesTheCountAndTheRoots() async {
        let (sut, _, fakes) = makeSUT()
        fakes.viewed = nil
        sut.thread.roots = [Self.comment("old")]
        sut.count = 4

        sut.begin(storyId: nil, payloadCount: 0, viewing: { fakes.viewed })

        XCTAssertEqual(sut.count, 0)
        XCTAssertTrue(sut.thread.roots.isEmpty)
    }

    func test_begin_dropsTheReplyTargetTheHeartsAndThePreviousThread() async {
        let (sut, _, fakes) = makeSUT()
        sut.replyTarget = Self.comment("r")
        sut.thread.roots = [Self.comment("old")]
        _ = sut.hearts.begin("old")

        sut.begin(storyId: "s1", payloadCount: 2, viewing: { fakes.viewed })

        XCTAssertNil(sut.replyTarget)
        XCTAssertTrue(sut.thread.roots.isEmpty)
        XCTAssertEqual(sut.thread.entity, .story("s1"))
        XCTAssertEqual(sut.hearts, CommentHeartLedger())
        XCTAssertEqual(sut.count, 2, "the payload count is the first approximation")
    }

    // MARK: - Opening reconciliation

    func test_begin_cacheDisagreesWithThePayload_takesTheCacheTotalAndPulses() async {
        let (sut, mock, fakes) = makeSUT()
        fakes.cached["post-s1"] = .fresh([Self.comment("c1", replies: 2), Self.comment("c2")], age: 1)

        sut.begin(storyId: "s1", payloadCount: 0, viewing: { fakes.viewed })
        await settle()

        XCTAssertEqual(sut.count, 4, "roots plus their replies")
        XCTAssertEqual(sut.reconciledCountPulse, 1)
        XCTAssertEqual(mock.getCommentsCallCount, 0, "a cache never waits for the network")
    }

    func test_begin_cacheConfirmsThePayload_staysSilent() async {
        let (sut, _, fakes) = makeSUT()
        fakes.cached["post-s1"] = .stale([Self.comment("c1"), Self.comment("c2")], age: 99)

        sut.begin(storyId: "s1", payloadCount: 2, viewing: { fakes.viewed })
        await settle()

        XCTAssertEqual(sut.count, 2)
        XCTAssertEqual(sut.reconciledCountPulse, 0, "a confirmed count never reopens the rail")
    }

    /// #15198 — une story en attente n'a aucun commentaire à confirmer : son
    /// id est local, aucune route ne le sert.
    func test_begin_pendingStory_neverAsksTheNetwork() async {
        let (sut, mock, fakes) = makeSUT()
        let pendingId = "\(PendingStoryMarker.prefix)\(UUID().uuidString)#0"
        fakes.viewed = pendingId
        mock.getCommentsResult = .success(Self.page([("c1", 0)]))

        sut.begin(storyId: pendingId, payloadCount: 0, viewing: { fakes.viewed })
        await settle()

        XCTAssertEqual(mock.getCommentsCallCount, 0)
        XCTAssertEqual(sut.count, 0)
    }

    func test_begin_staleZeroWithoutCache_confirmsAgainstTheNetworkAndPulses() async {
        let (sut, mock, fakes) = makeSUT()
        mock.getCommentsResult = .success(Self.page([("c1", 1), ("c2", 0)]))

        sut.begin(storyId: "s1", payloadCount: 0, viewing: { fakes.viewed })
        await settle()

        XCTAssertEqual(mock.getCommentsCallCount, 1)
        XCTAssertEqual(sut.count, 3)
        XCTAssertEqual(sut.reconciledCountPulse, 1)
    }

    func test_begin_nonZeroPayloadWithoutCache_neverAsksTheNetwork() async {
        let (sut, mock, fakes) = makeSUT()

        sut.begin(storyId: "s1", payloadCount: 3, viewing: { fakes.viewed })
        await settle()

        XCTAssertEqual(mock.getCommentsCallCount, 0)
        XCTAssertEqual(sut.count, 3)
    }

    func test_begin_viewerMovedOnBeforeTheCacheAnswered_writesNothing() async {
        let (sut, _, fakes) = makeSUT()
        fakes.cached["post-s1"] = .fresh([Self.comment("c1")], age: 1)
        fakes.viewed = "s2"

        sut.begin(storyId: "s1", payloadCount: 0, viewing: { fakes.viewed })
        await settle()

        XCTAssertEqual(sut.count, 0)
        XCTAssertEqual(sut.reconciledCountPulse, 0)
    }

    // MARK: - The rest of the thread (#26661)

    /// A kept page is the beginning of the thread, not its size: the served count stays, and the rail is not reopened.
    func test_begin_aCacheOfOnePage_neverLowersTheServedCount() async {
        let (sut, _, fakes) = makeSUT()
        fakes.cached["post-s1"] = .fresh((1...50).map { Self.row($0) }, age: 1)

        sut.begin(storyId: "s1", payloadCount: 120, viewing: { fakes.viewed })
        await settle()

        XCTAssertEqual(sut.count, 120)
        XCTAssertEqual(sut.reconciledCountPulse, 0)
    }

    func test_loadRoots_freshCacheOfOnePage_offersTheRest_andTheNextPageAdds() async {
        let (sut, mock, fakes) = makeSUT()
        fakes.cached["post-s1"] = .fresh((1...50).map { Self.row($0) }, age: 1)
        mock.getCommentsResultsQueue = [.success(Self.numbered(1...50, cursor: "k50")),
                                        .success(Self.numbered(51...100, cursor: "k100"))]
        sut.begin(storyId: "s1", payloadCount: 120, viewing: { fakes.viewed })
        await settle()

        sut.loadRoots()
        await settle()
        XCTAssertEqual(sut.thread.nextRootsPage, .offered)
        XCTAssertEqual(sut.count, 120)
        XCTAssertEqual(mock.getCommentsCallCount, 0, "a fresh cache still asks nothing")

        await sut.loadMoreRoots()

        XCTAssertEqual(sut.roots.map(\.id), (1...100).map { "c\($0)" })
        XCTAssertEqual(mock.lastGetCommentsCursor, "k50")
        XCTAssertEqual(sut.count, 120)
    }

    func test_loadMoreRoots_theLastPage_countsWhatWasRead_andLeavesNoButton() async {
        let (sut, mock, fakes) = makeSUT()
        mock.getCommentsResultsQueue = [.success(Self.numbered(1...50, cursor: "k50")), .success(Self.numbered(51...60))]
        sut.begin(storyId: "s1", payloadCount: 63, viewing: { fakes.viewed })
        sut.loadRoots()
        await settle()
        XCTAssertEqual(sut.thread.nextRootsPage, .offered)
        XCTAssertEqual(sut.count, 63)

        await sut.loadMoreRoots()

        XCTAssertEqual(sut.count, 60)
        XCTAssertEqual(sut.thread.nextRootsPage, .none)
    }

    /// A notification keeps only the few comments it carries: they are not the thread, and the rest stays within reach.
    func test_begin_aCacheOfAFewRows_neverLowersTheServedCount_andTheRestIsOffered() async {
        let (sut, mock, fakes) = makeSUT()
        fakes.cached["post-s1"] = .fresh((1...3).map { Self.row($0) }, age: 1)
        mock.getCommentsResult = .success(Self.numbered(1...50, cursor: "k50"))

        sut.begin(storyId: "s1", payloadCount: 120, viewing: { fakes.viewed })
        await settle()
        XCTAssertEqual(sut.count, 120)
        XCTAssertEqual(sut.reconciledCountPulse, 0)

        sut.loadRoots()
        await settle()
        XCTAssertEqual(sut.thread.nextRootsPage, .offered)

        await sut.loadMoreRoots()
        XCTAssertEqual(sut.roots.map(\.id), (1...50).map { "c\($0)" })
        XCTAssertEqual(sut.count, 120)
    }

    /// Offline over a kept page: the count the server gave stays, and so does the way to the rest.
    func test_loadRoots_offlineOverAKeptPage_keepsTheServedCount() async {
        let (sut, mock, fakes) = makeSUT()
        fakes.cached["post-s1"] = .stale((1...50).map { Self.row($0) }, age: 300)
        mock.getCommentsResult = .failure(URLError(.notConnectedToInternet))
        sut.begin(storyId: "s1", payloadCount: 120, viewing: { fakes.viewed })

        sut.loadRoots()
        await settle()

        XCTAssertEqual(sut.roots.count, 50)
        XCTAssertEqual(sut.count, 120)
        XCTAssertEqual(sut.thread.nextRootsPage, .offered)
    }

    /// A gateway that serves no reply previews: a press reads the next page, not again the replies already on screen.
    func test_loadMoreRoots_readsNoReplyThreadTwice() async {
        let (sut, mock, fakes) = makeSUT()
        let first: PaginatedAPIResponse<[APIPostComment]> = JSONStub.decode("""
        {"success":true,"data":[{"id":"c1","content":"c","replyCount":1,"createdAt":"2025-12-31T23:59:00Z","author":{"id":"a1","username":"alice"}}],
         "pagination":{"limit":50,"hasMore":true,"nextCursor":"k1"}}
        """)
        mock.getCommentsResultsQueue = [.success(first), .success(Self.numbered(2...3))]
        mock.getCommentRepliesResult = .success(Self.page([("r1", 0)]))
        sut.begin(storyId: "s1", payloadCount: 4, viewing: { fakes.viewed })
        sut.loadRoots()
        await settle()
        XCTAssertEqual(mock.getCommentRepliesCallCount, 1)

        await sut.loadMoreRoots()

        XCTAssertEqual(sut.roots.map(\.id), ["c1", "c2", "c3"])
        XCTAssertEqual(mock.getCommentRepliesCallCount, 1)
    }

    /// The reader swiped while the page travelled: nothing of it lands in the next story.
    func test_loadMoreRoots_theReaderMovedOn_changesNothing() async {
        let (sut, mock, fakes) = makeSUT()
        mock.getCommentsResultsQueue = [.success(Self.numbered(1...50, cursor: "k50")), .success(Self.numbered(51...60))]
        sut.begin(storyId: "s1", payloadCount: 60, viewing: { fakes.viewed })
        sut.loadRoots()
        await settle()
        mock.duringGetComments = {
            fakes.viewed = "s2"
            sut.begin(storyId: "s2", payloadCount: 4, viewing: { fakes.viewed })
        }

        await sut.loadMoreRoots()

        XCTAssertEqual(sut.count, 4)
        XCTAssertTrue(sut.roots.isEmpty)
    }

    // MARK: - Realtime

    func test_applyAdded_forTheViewedStory_appendsTheRowAndTakesTheServerCount() {
        let (sut, _, fakes) = makeSUT()
        sut.begin(storyId: "s1", payloadCount: 0, viewing: { fakes.viewed })
        sut.thread.roots = [Self.comment("c0")]
        let data: SocketCommentAddedData = JSONStub.decode("""
        {"postId":"s1","comment":{"id":"c-new","content":"Salut","createdAt":"2026-01-15T12:00:00.000Z","author":{"id":"other","username":"other"}},"commentCount":7}
        """)

        sut.applyAdded(data, languages: ["fr"])

        XCTAssertEqual(sut.thread.roots.map(\.id), ["c0", "c-new"])
        XCTAssertEqual(sut.count, 7)
        XCTAssertEqual(sut.reconciledCountPulse, 0, "live activity never pulses the rail")
    }

    func test_applyAdded_forAnotherStory_isIgnored() {
        let (sut, _, fakes) = makeSUT()
        sut.begin(storyId: "s1", payloadCount: 1, viewing: { fakes.viewed })
        let data: SocketCommentAddedData = JSONStub.decode("""
        {"postId":"other","comment":{"id":"c-new","content":"Salut","createdAt":"2026-01-15T12:00:00.000Z","author":{"id":"other","username":"other"}},"commentCount":7}
        """)

        sut.applyAdded(data, languages: ["fr"])

        XCTAssertTrue(sut.thread.roots.isEmpty)
        XCTAssertEqual(sut.count, 1)
    }

    func test_applyReaction_heartAggregateIsAuthoritativeForARoot() {
        let (sut, _, fakes) = makeSUT()
        sut.begin(storyId: "s1", payloadCount: 1, viewing: { fakes.viewed })
        sut.thread.roots = [Self.comment("c1", likes: 1)]
        let event: SocketCommentReactionUpdateEvent = JSONStub.decode("""
        {"commentId":"c1","postId":"s1","userId":"u9","emoji":"\u{2764}\u{FE0F}","action":"added","aggregation":{"emoji":"\u{2764}\u{FE0F}","count":3,"userIds":["u8","u9","u7"],"hasCurrentUser":false}}
        """)

        sut.applyReaction(event)

        XCTAssertEqual(sut.thread.roots.first?.likes, 3)
    }

    func test_applyReaction_heartOnAReply_updatesTheReplyRow() {
        let (sut, _, fakes) = makeSUT()
        sut.begin(storyId: "s1", payloadCount: 1, viewing: { fakes.viewed })
        sut.thread.roots = [Self.comment("c1", replies: 1)]
        sut.thread.replies = ["c1": [Self.comment("r1", parentId: "c1")]]
        let event: SocketCommentReactionUpdateEvent = JSONStub.decode("""
        {"commentId":"r1","postId":"s1","userId":"u9","emoji":"\u{2764}\u{FE0F}","action":"added","aggregation":{"emoji":"\u{2764}\u{FE0F}","count":5,"userIds":["u9"],"hasCurrentUser":false}}
        """)

        sut.applyReaction(event)

        XCTAssertEqual(sut.thread.replies["c1"]?.first?.likes, 5)
    }

    /// Un commentaire porte plusieurs réactions depuis #24713 : un autre emoji
    /// que le cœur se compte SOUS SON NOM, sans toucher au compte du cœur, et
    /// `likes` reste la somme du résumé (#24792).
    func test_applyReaction_anotherEmoji_isCountedUnderItsOwnEmoji_leavingTheHeartAlone() {
        let (sut, _, fakes) = makeSUT()
        sut.begin(storyId: "s1", payloadCount: 1, viewing: { fakes.viewed })
        sut.thread.roots = [Self.comment("c1", likes: 1)]
        let event: SocketCommentReactionUpdateEvent = JSONStub.decode("""
        {"commentId":"c1","postId":"s1","userId":"u9","emoji":"🔥","action":"added","aggregation":{"emoji":"🔥","count":3,"userIds":["u9"],"hasCurrentUser":false}}
        """)

        sut.applyReaction(event)

        let root = sut.thread.roots.first
        XCTAssertEqual(root?.reactionSummary?[StoryViewerView.heartEmoji], 1)
        XCTAssertEqual(root?.reactionSummary?["🔥"], 3)
        XCTAssertEqual(root?.likes, 4)
    }

    // MARK: - Hearts

    func test_toggleLike_undelivered_rollsTheHeartBack() async {
        let (sut, _, fakes) = makeSUT()
        sut.begin(storyId: "s1", payloadCount: 1, viewing: { fakes.viewed })
        fakes.heartDelivered = false

        await sut.toggleLike(Self.comment("c1"))

        XCTAssertFalse(sut.hearts.isLiked("c1"))
        XCTAssertFalse(sut.hearts.isInFlight("c1"))
        XCTAssertEqual(fakes.hearts.first?.postId, "s1")
    }

    func test_toggleLike_delivered_keepsTheHeart() async {
        let (sut, _, fakes) = makeSUT()
        sut.begin(storyId: "s1", payloadCount: 1, viewing: { fakes.viewed })

        await sut.toggleLike(Self.comment("c1"))

        XCTAssertTrue(sut.hearts.isLiked("c1"))
    }

    // MARK: - Sending

    func test_insertOptimistic_countsTheRow_andARefusedDeliveryUncountsIt() async {
        let (sut, _, fakes) = makeSUT()
        sut.begin(storyId: "s1", payloadCount: 0, viewing: { fakes.viewed })
        sut.insertOptimistic(FeedComment.optimistic(id: "cmid", by: nil, content: "hi", parentId: nil,
                                                    effectFlags: nil, originalLanguage: "fr"))
        XCTAssertEqual(sut.count, 1)

        sut.uncountRefused(storyId: "s1")

        XCTAssertEqual(sut.count, 0)
    }

    func test_uncountRefused_afterTheViewerMovedOn_leavesTheNewSlideCountAlone() {
        let (sut, _, fakes) = makeSUT()
        sut.begin(storyId: "s2", payloadCount: 5, viewing: { fakes.viewed })
        fakes.viewed = "s2"

        sut.uncountRefused(storyId: "s1")

        XCTAssertEqual(sut.count, 5)
    }

    func test_rollBack_withdrawsTheOptimisticRowAndUncountsIt() {
        let (sut, _, fakes) = makeSUT()
        sut.begin(storyId: "s1", payloadCount: 0, viewing: { fakes.viewed })
        sut.insertOptimistic(FeedComment.optimistic(id: "cmid", by: nil, content: "hi", parentId: nil,
                                                    effectFlags: nil, originalLanguage: "fr"))

        sut.rollBack(id: "cmid", parentId: nil)

        XCTAssertTrue(sut.thread.roots.isEmpty)
        XCTAssertEqual(sut.count, 0)
    }

    // MARK: - Sending a comment

    private static func draft(_ text: String = "bravo", parentId: String? = nil) -> StoryCommentDraft {
        StoryCommentDraft(storyId: "s1", text: text, effectFlags: 4, parentId: parentId,
                          media: [], location: nil, language: "de")
    }

    private struct Offline: Error {}

    func test_stage_appendsTheOptimisticRow_countsIt_andKeysItByTheCmidOfThePayload() {
        let (sut, _, fakes) = makeSUT()
        sut.begin(storyId: "s1", payloadCount: 2, viewing: { fakes.viewed })

        let payload = sut.stage(Self.draft(), author: nil)

        XCTAssertEqual(sut.thread.roots.map(\.id), [payload.clientMutationId])
        XCTAssertEqual(sut.thread.roots.first?.originalLanguage, "de", "the row carries the declared language")
        XCTAssertEqual(sut.count, 3)
        XCTAssertEqual(payload.postId, "s1")
        XCTAssertEqual(payload.content, "bravo")
        XCTAssertEqual(payload.originalLanguage, "de", "direct send and queue declare the composer language")
        XCTAssertEqual(payload.effectFlags, 4)
        XCTAssertEqual(payload.authorId, "")
    }

    func test_deliver_delivered_keepsTheRowAndTheCount() async {
        let (sut, _, fakes) = makeSUT()
        sut.begin(storyId: "s1", payloadCount: 0, viewing: { fakes.viewed })
        let payload = sut.stage(Self.draft(), author: nil)

        let carried = await sut.deliver(payload, media: [])

        XCTAssertTrue(carried)
        XCTAssertEqual(sut.count, 1)
        XCTAssertEqual(sut.thread.roots.count, 1)
    }

    func test_deliver_nothingCarriesIt_withdrawsTheRow_uncountsIt_andGivesItBack() async {
        let (sut, _, fakes) = makeSUT(transport: CommentSendTransport(
            publish: { _, _ in throw Offline() }, entrust: { _, _, _ in throw Offline() }))
        sut.begin(storyId: "s1", payloadCount: 0, viewing: { fakes.viewed })
        let payload = sut.stage(Self.draft(), author: nil)

        let carried = await sut.deliver(payload, media: [])

        XCTAssertFalse(carried, "the view gives the comment back to the composer")
        XCTAssertEqual(sut.count, 0)
        XCTAssertTrue(sut.thread.roots.isEmpty)
    }

    func test_deliver_entrustedToTheQueue_keepsTheRowForTheEcho() async {
        let (sut, _, fakes) = makeSUT(transport: CommentSendTransport(
            publish: { _, _ in throw Offline() }, entrust: { _, _, _ in }))
        sut.begin(storyId: "s1", payloadCount: 0, viewing: { fakes.viewed })
        let payload = sut.stage(Self.draft(), author: nil)

        let carried = await sut.deliver(payload, media: [])

        XCTAssertTrue(carried)
        XCTAssertEqual(sut.count, 1)
    }

    // MARK: - Realtime

    func test_observeRealtime_appliesTheSocketCommentsAndHeartsOfTheViewedStory() async {
        let (sut, _, fakes) = makeSUT()
        let socket = MockSocialSocket()
        sut.begin(storyId: "s1", payloadCount: 1, viewing: { fakes.viewed })
        sut.observeRealtime(socket: socket, languages: { ["fr"] })
        let added: SocketCommentAddedData = JSONStub.decode("""
        {"postId":"s1","comment":{"id":"c-new","content":"Salut","createdAt":"2026-01-15T12:00:00.000Z","author":{"id":"other","username":"other"}},"commentCount":2}
        """)
        let heart: SocketCommentReactionUpdateEvent = JSONStub.decode("""
        {"commentId":"c-new","postId":"s1","userId":"u9","emoji":"\u{2764}\u{FE0F}","action":"added","aggregation":{"emoji":"\u{2764}\u{FE0F}","count":2,"userIds":["u9"],"hasCurrentUser":false}}
        """)

        socket.commentAdded.send(added)
        await settle()
        socket.commentReactionAdded.send(heart)
        await settle()

        XCTAssertEqual(sut.thread.roots.map(\.id), ["c-new"])
        XCTAssertEqual(sut.thread.roots.first?.likes, 2)
        XCTAssertEqual(sut.count, 2)
    }

    func test_observeRealtime_aVoiceNoteOfTheViewedStoryReceivesItsTranscription() async {
        let (sut, _, fakes) = makeSUT()
        let socket = MockSocialSocket()
        sut.begin(storyId: "s1", payloadCount: 1, viewing: { fakes.viewed })
        sut.observeRealtime(socket: socket, languages: { ["fr"] })
        sut.thread.roots = [Self.comment("c1")]
        let enriched: SocketCommentMediaUpdatedData = JSONStub.decode("""
        {"postId":"s1","commentId":"c1","comment":{"id":"c1","content":"","createdAt":"2026-01-15T12:00:00.000Z","author":{"id":"other","username":"other"},"media":[{"id":"m1","fileUrl":"https://cdn/audio.m4a","mimeType":"audio/m4a","transcription":{"text":"salut","language":"fr"}}]}}
        """)
        let elsewhere: SocketCommentMediaUpdatedData = JSONStub.decode("""
        {"postId":"s2","commentId":"c1","comment":{"id":"c1","content":"","createdAt":"2026-01-15T12:00:00.000Z","author":{"id":"other","username":"other"},"media":[{"id":"m1","fileUrl":"https://cdn/other.m4a","mimeType":"audio/m4a","transcription":{"text":"autre","language":"fr"}}]}}
        """)

        socket.commentMediaUpdated.send(enriched)
        await settle()
        XCTAssertEqual(sut.thread.roots.first?.media.first?.transcription?.text, "salut",
                       "a voice note opened in a story must get its transcript live (#24125)")

        socket.commentMediaUpdated.send(elsewhere)
        await settle()
        XCTAssertEqual(sut.thread.roots.first?.media.first?.transcription?.text, "salut",
                       "another story's event writes nothing here")
    }

    func test_end_dropsTheSocketSubscriptions_andAnAppearanceReArmsThem() async {
        let (sut, _, fakes) = makeSUT()
        let socket = MockSocialSocket()
        sut.begin(storyId: "s1", payloadCount: 1, viewing: { fakes.viewed })
        sut.observeRealtime(socket: socket, languages: { ["fr"] })
        let added: SocketCommentAddedData = JSONStub.decode("""
        {"postId":"s1","comment":{"id":"c-new","content":"Salut","createdAt":"2026-01-15T12:00:00.000Z","author":{"id":"other","username":"other"}},"commentCount":5}
        """)

        sut.end()
        socket.commentAdded.send(added)
        await settle()
        XCTAssertTrue(sut.thread.roots.isEmpty, "a reader that left writes nothing")
        XCTAssertEqual(sut.count, 1)

        sut.begin(storyId: "s1", payloadCount: 1, viewing: { fakes.viewed })
        sut.observeRealtime(socket: socket, languages: { ["fr"] })
        socket.commentAdded.send(added)
        await settle()
        XCTAssertEqual(sut.thread.roots.map(\.id), ["c-new"])
        XCTAssertEqual(sut.count, 5)
    }

    func test_end_releasesWhatTheViewingProbeAndTheRealtimeLanguagesCaptured() {
        final class ReaderState { let id = "s1" }
        let (sut, _, _) = makeSUT()
        let socket = MockSocialSocket()
        weak var released: ReaderState?
        do {
            let reader = ReaderState()
            released = reader
            sut.begin(storyId: "s1", payloadCount: 0, viewing: { reader.id })
            sut.observeRealtime(socket: socket, languages: { [reader.id] })
        }
        XCTAssertNotNil(released, "the session holds the reader while it reads")

        sut.end()

        XCTAssertNil(released, "the reader's state must not outlive its exit through the session it owns")
    }

    func test_theReaderEndsItsSessionWhenItDisappears() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Stories/Views/StoryViewerView+Lifecycle.swift")
        let source = try String(contentsOf: url, encoding: .utf8)
        guard let start = source.range(of: "func viewerWillDisappear()"),
              let end = source.range(of: "\n    }", range: start.upperBound..<source.endIndex) else {
            return XCTFail("viewerWillDisappear not found")
        }
        XCTAssertTrue(source[start.upperBound..<end.lowerBound].contains("commentSession.end()"))
    }

    func test_observeRealtime_removedHeartsEditsAndTranslationsReachTheViewedStory_inTheLanguagesOfTheEvent() async {
        let (sut, _, fakes) = makeSUT()
        let socket = MockSocialSocket()
        var languages = ["fr"]
        sut.begin(storyId: "s1", payloadCount: 1, viewing: { fakes.viewed })
        sut.observeRealtime(socket: socket, languages: { languages })
        sut.thread.roots = [Self.comment("c1", likes: 3)]
        let removed: SocketCommentReactionUpdateEvent = JSONStub.decode("""
        {"commentId":"c1","postId":"s1","userId":"u9","emoji":"\u{2764}\u{FE0F}","action":"removed","aggregation":{"emoji":"\u{2764}\u{FE0F}","count":1,"userIds":["u8"],"hasCurrentUser":false}}
        """)
        let updated: SocketCommentUpdatedData = JSONStub.decode("""
        {"postId":"s1","comment":{"id":"c1","content":"Edited","originalLanguage":"en","createdAt":"2026-01-15T12:00:00.000Z","author":{"id":"other","username":"other"}}}
        """)

        socket.commentReactionRemoved.send(removed)
        await settle()
        XCTAssertEqual(sut.thread.roots.first?.likes, 1)

        socket.commentUpdated.send(updated)
        await settle()
        XCTAssertEqual(sut.thread.roots.first?.content, "Edited")

        languages = ["es"]
        let translated: SocketCommentTranslationUpdatedData = JSONStub.decode("""
        {"postId":"s1","commentId":"c1","language":"es","translation":{"text":"Editado"}}
        """)
        socket.commentTranslationUpdated.send(translated)
        await settle()
        XCTAssertEqual(sut.thread.roots.first?.translatedContent, "Editado",
                       "the Prism chain is read at the event, so a language override applies at once")
    }
}
