import XCTest
import GRDB
@testable import MeeshySDK
@testable import Meeshy

/// Les écrivains du registre des récents (#23181), éprouvés par leur entrée
/// publique avec un registre simulé.
@MainActor
final class RecentUsageWritersTests: XCTestCase {

    // MARK: Vus — la session d'engagement est LE site où un contenu est regardé

    private func makeTracker(ledger: MockRecentUsageLedger) -> EngagementTracker {
        EngagementTracker(sink: MockEngagementSink(), nowMs: { 0 }, userIdProvider: { "u1" },
                          consentProvider: { true }, recentUsage: ledger)
    }

    func test_engagementBegin_post_recordsPostViewed() {
        let ledger = MockRecentUsageLedger()

        makeTracker(ledger: ledger).begin(postId: "p1", contentType: .post, surface: .detail)

        XCTAssertEqual(ledger.ids(.postViewed), ["p1"])
    }

    func test_engagementBegin_reel_recordsReelViewed() {
        let ledger = MockRecentUsageLedger()

        makeTracker(ledger: ledger).begin(postId: "r1", contentType: .reel, surface: .reels)

        XCTAssertEqual(ledger.ids(.reelViewed), ["r1"])
    }

    func test_engagementBegin_storyOrStatus_recordsNothing() {
        let ledger = MockRecentUsageLedger()
        let tracker = makeTracker(ledger: ledger)

        tracker.begin(postId: "s1", contentType: .story, surface: .storyViewer)
        tracker.begin(postId: "m1", contentType: .status, surface: .statusBubble)

        XCTAssertTrue(ledger.recorded.isEmpty)
    }

    func test_engagementBegin_pendingPublication_recordsNothing() {
        let ledger = MockRecentUsageLedger()

        makeTracker(ledger: ledger).begin(postId: ClientMutationId.generate(), contentType: .post, surface: .detail)

        XCTAssertTrue(ledger.recorded.isEmpty)
    }

    // MARK: Likés et publiés — l'écho serveur, d'où qu'on ait liké ou publié

    private func makeHandler(ledger: MockRecentUsageLedger) throws -> (FeedSocketHandler, MockSocialSocket) {
        let queue = try DatabaseQueue()
        try FeedDatabaseMigrations.runAll(on: queue)
        let socket = MockSocialSocket()
        let handler = FeedSocketHandler(persistence: FeedPersistenceActor(dbWriter: queue), socialSocket: socket,
                                        currentUserIdProvider: { "me" }, recentUsage: ledger)
        handler.arm()
        return (handler, socket)
    }

    private func liked(_ postId: String, by userId: String) -> SocketPostLikedData {
        JSONStub.decode(#"{"postId":"\#(postId)","userId":"\#(userId)","emoji":"❤️","likeCount":1,"reactionSummary":{}}"#)
    }

    private func unliked(_ postId: String, by userId: String) -> SocketPostUnlikedData {
        JSONStub.decode(#"{"postId":"\#(postId)","userId":"\#(userId)","likeCount":0,"reactionSummary":{}}"#)
    }

    private func post(_ id: String, by authorId: String) -> APIPost {
        JSONStub.decode(#"{"id":"\#(id)","type":"REEL","content":"x","createdAt":"2026-01-01T00:00:00.000Z","author":{"id":"\#(authorId)","username":"u"}}"#)
    }

    func test_postLikedByMe_recordsLiked_byOthers_recordsNothing() async throws {
        let ledger = MockRecentUsageLedger()
        let (handler, socket) = try makeHandler(ledger: ledger)
        defer { handler.disarm() }

        socket.postLiked.send(liked("p1", by: "me"))
        socket.postLiked.send(liked("p2", by: "someone"))
        await handler.awaitPendingEvents()

        XCTAssertEqual(ledger.ids(.liked), ["p1"])
    }

    func test_postUnlikedByMe_forgetsTheLike() async throws {
        let ledger = MockRecentUsageLedger()
        let (handler, socket) = try makeHandler(ledger: ledger)
        defer { handler.disarm() }

        socket.postUnliked.send(unliked("p1", by: "me"))
        socket.postUnliked.send(unliked("p2", by: "someone"))
        await handler.awaitPendingEvents()

        XCTAssertEqual(ledger.forgotten.map(\.id), ["p1"])
        XCTAssertEqual(ledger.forgotten.first?.kind, .liked)
    }

    func test_postCreatedByMe_recordsPublished_byOthers_recordsNothing() async throws {
        let ledger = MockRecentUsageLedger()
        let (handler, socket) = try makeHandler(ledger: ledger)
        defer { handler.disarm() }

        socket.simulatePostCreated(post("mine", by: "me"))
        socket.simulatePostCreated(post("theirs", by: "someone"))
        await handler.awaitPendingEvents()

        XCTAssertEqual(ledger.ids(.published), ["mine"])
    }

    // MARK: Message qui part — streak, flamme et récents au même instant

    func test_messageDeparture_recordsWhatTheMessageCarries() {
        let ledger = MockRecentUsageLedger()
        let outgoing = OutgoingMessage(
            conversationId: ConversationID("c1"), content: "🎉", relation: .none,
            attachments: OutgoingAttachments(ids: ["i1"], previews: [MeeshyMessageAttachment(id: "i1", mimeType: "image/png")])
        )

        MessageDeparture(recentUsage: ledger, marksActivity: { _ in }).mark(outgoing, in: "c1")

        XCTAssertEqual(ledger.recorded.map(\.kind), [.image, .emoji])
    }
}
