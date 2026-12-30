import XCTest
@testable import MeeshySDK
@testable import Meeshy

/// The reader's reaction ledger owns what the viewer sees of the current
/// story's reactions (#13135): the count, this viewer's emojis, the optimistic
/// append and its rollback when the server refuses.
@MainActor
final class StoryReactionLedgerTests: XCTestCase {

    private func makeSUT(error: Error? = nil) -> (StoryReactionLedger, MockAPIClientForApp, MockOfflineQueue) {
        let api = MockAPIClientForApp()
        api.errorToThrow = error
        api.stub("/posts/story-0/like", result: JSONStub.decode("""
        { "success": true, "data": {}, "error": null }
        """) as APIResponse<AnyCodable>)
        let queue = MockOfflineQueue()
        return (StoryReactionLedger(service: StoryInteractionService(api: api), queue: queue, toasts: MockFeedbackToast()), api, queue)
    }

    func test_begin_seedsTheStoryState() {
        let (sut, _, _) = makeSUT()

        sut.begin(count: 4, userReactions: ["👍"])

        XCTAssertEqual(sut.count, 4)
        XCTAssertEqual(sut.userReactions, ["👍"])
        XCTAssertTrue(sut.hasReacted)
    }

    func test_react_appliesOptimistically_once_perEmoji() {
        let (sut, _, _) = makeSUT()
        sut.begin(count: 3, userReactions: ["👍"])

        sut.react("🔥", storyId: "story-0", viewing: { "story-0" })
        sut.react("👍", storyId: "story-0", viewing: { "story-0" })

        XCTAssertEqual(sut.count, 4)
        XCTAssertEqual(sut.userReactions, ["👍", "🔥"])
    }

    func test_aServerRefusal_restoresTheSnapshot() async {
        let (sut, _, queue) = makeSUT(error: MeeshyError.server(statusCode: 409, message: "REACTION_LIMIT_REACHED"))
        sut.begin(count: 3, userReactions: ["👍"])

        await sut.react("🔥", storyId: "story-0", viewing: { "story-0" }).value

        XCTAssertEqual(sut.count, 3)
        XCTAssertEqual(sut.userReactions, ["👍"])
        XCTAssertTrue(queue.enqueueCalls.isEmpty)
    }

    // MARK: - #26885 — un refus se dit à l'écran

    private func toasts(after error: Error?, queueRefuses: Bool = false, viewing: String = "story-0") async -> [String] {
        let api = MockAPIClientForApp()
        api.errorToThrow = error
        api.stub("/posts/story-0/like", result: JSONStub.decode("""
        { "success": true, "data": {}, "error": null }
        """) as APIResponse<AnyCodable>)
        let queue = MockOfflineQueue()
        if queueRefuses { queue.enqueueResult = .failure(NSError(domain: "queue", code: 1)) }
        let toast = MockFeedbackToast()
        let sut = StoryReactionLedger(service: StoryInteractionService(api: api), queue: queue, toasts: toast)
        await sut.react("🔥", storyId: "story-0", viewing: { viewing }).value
        return toast.errorMessages
    }

    func test_aServerRefusal_saysWhy_once() async {
        let gone = await toasts(after: MeeshyError.server(statusCode: 404, message: "Post not found"))
        let forbidden = await toasts(after: MeeshyError.forbidden(reason: "nope", body: nil))
        let tooMany = await toasts(after: MeeshyError.server(statusCode: 409, message: "REACTION_LIMIT_REACHED"))
        let tooFast = await toasts(after: MeeshyError.server(statusCode: 429, message: "Trop de requetes"))

        XCTAssertEqual([gone.count, forbidden.count, tooMany.count, tooFast.count], [1, 1, 1, 1])
        XCTAssertEqual(gone, forbidden, "story retirée ou fermée à ce lecteur : la même phrase")
        XCTAssertEqual(Set(gone + tooMany + tooFast).count, 3, "trois causes, trois phrases")
        XCTAssertFalse((gone + tooMany + tooFast).contains { $0.contains("REACTION_LIMIT") || $0.contains("Post not found") || $0 == "Trop de requetes" },
                       "le texte de la passerelle n'est jamais montré")
    }

    func test_theDailyLimit_keepsItsOwnSentence() async {
        let refusal = MeeshyError.rejected(APIRejection(statusCode: 429, code: "DAILY_REACTION_LIMIT", message: "x",
                                                        resetAt: Date(timeIntervalSince1970: 1_798_700_000), limit: 100))
        let shown = await toasts(after: refusal)

        XCTAssertEqual(shown, [DailyGestureLimitNotice.refusalText(refusal)])
        let otherRefusal = await toasts(after: MeeshyError.server(statusCode: 429, message: "x"))
        XCTAssertNotEqual(shown, otherRefusal)
    }

    func test_aQueueThatRefusesTheReaction_saysItWasNotSent() async {
        let shown = await toasts(after: MeeshyError.network(.noConnection), queueRefuses: true)
        XCTAssertEqual(shown.count, 1)
    }

    func test_aTransportFailure_aSuccess_orAStoryLeft_saysNothing() async {
        let offline = await toasts(after: MeeshyError.network(.noConnection))
        let accepted = await toasts(after: nil)
        let left = await toasts(after: MeeshyError.server(statusCode: 404, message: "Post not found"), viewing: "story-1")
        XCTAssertEqual(offline + accepted + left, [])
    }

    func test_aRefusalAfterSwipingAway_leavesTheOtherStoryAlone() async {
        let (sut, _, _) = makeSUT(error: MeeshyError.server(statusCode: 409, message: "REACTION_LIMIT_REACHED"))
        sut.begin(count: 3, userReactions: [])
        let task = sut.react("🔥", storyId: "story-0", viewing: { "story-1" })
        sut.begin(count: 9, userReactions: ["😍"])

        await task.value

        XCTAssertEqual(sut.count, 9)
        XCTAssertEqual(sut.userReactions, ["😍"])
    }

    func test_aTransportFailure_queuesTheReaction_andKeepsTheOptimism() async throws {
        let (sut, api, queue) = makeSUT(error: MeeshyError.network(.noConnection))
        sut.begin(count: 0, userReactions: [])

        await sut.react("🔥", storyId: "story-0", viewing: { "story-0" }).value

        XCTAssertEqual(api.postCount, 1)
        XCTAssertEqual(queue.enqueueCalls.first?.kind, .toggleLikePost)
        XCTAssertEqual(queue.enqueueCalls.first?.conversationId, "story-0")
        let payload = try XCTUnwrap(queue.lastPayload as? ToggleLikePostPayload)
        XCTAssertEqual(payload.postId, "story-0")
        XCTAssertEqual(payload.emoji, "🔥")
        XCTAssertTrue(payload.liked)
        XCTAssertEqual(sut.count, 1)
        XCTAssertEqual(sut.userReactions, ["🔥"])
    }

    func test_aSuccess_leavesTheQueueUntouched() async {
        let (sut, api, queue) = makeSUT()
        sut.begin(count: 0, userReactions: [])

        await sut.react("🔥", storyId: "story-0", viewing: { "story-0" }).value

        XCTAssertEqual(api.requestEndpoints.last, "/posts/story-0/like")
        XCTAssertTrue(queue.enqueueCalls.isEmpty)
        XCTAssertEqual(sut.count, 1)
    }

    // MARK: - #22630 — ce que le lecteur observe de la story servie

    func test_servedReactions_myLikeRecognisedAlone_isAChange() {
        let unliked = StoryItem(id: "story-0", reactionCount: 4, currentUserReactions: [])
        let liked = StoryItem(id: "story-0", reactionCount: 4, currentUserReactions: ["❤️"])

        XCTAssertNotEqual(StoryServedReactions(unliked), StoryServedReactions(liked),
                          "un j'aime reconnu à compteur égal doit rallumer le cœur")
    }

    func test_servedReactions_reseedTheLedger_withTheServedCountAndMyLike() {
        let (sut, _, _) = makeSUT()
        let served = StoryServedReactions(StoryItem(id: "story-0", reactionCount: 7, currentUserReactions: ["❤️"]))

        sut.begin(count: served.count, userReactions: served.userReactions)

        XCTAssertEqual(sut.count, 7)
        XCTAssertTrue(sut.hasReacted)
    }

    func test_servedReactions_noStory_isEmpty() {
        let none = StoryServedReactions(nil)

        XCTAssertEqual(none.count, 0)
        XCTAssertEqual(none.userReactions, [])
    }
}
