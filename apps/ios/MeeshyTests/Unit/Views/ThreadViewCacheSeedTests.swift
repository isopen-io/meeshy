import XCTest
import MeeshySDK
@testable import Meeshy

/// `ThreadView.loadReplies()` used to apply the cache seed unconditionally
/// (`if !seeded.isEmpty { replies = seeded }`), even when it runs as the
/// post-send refresh in `sendReply()` — AFTER an optimistic reply had
/// already been appended to `replies`. Since `CacheCoordinator.shared
/// .messages` is never written to by the send path, `seeded` never carries
/// that optimistic row, so the unconditional overwrite silently dropped a
/// reply that had just been sent successfully. `shouldApplyCacheSeed` is
/// the pure decision extracted from that call site: seed only fills a cold
/// (empty) view, it never clobbers replies already on screen.
final class ThreadViewCacheSeedTests: XCTestCase {

    private func makeReply(id: String = "r1") -> MeeshyMessage {
        MeeshyMessage(id: id, conversationId: "conv-1", content: "hello")
    }

    func test_shouldApplyCacheSeed_emptyCurrentAndNonEmptySeed_returnsTrue() {
        XCTAssertTrue(
            ThreadView.shouldApplyCacheSeed(currentReplies: [], seeded: [makeReply()])
        )
    }

    func test_shouldApplyCacheSeed_emptyCurrentAndEmptySeed_returnsFalse() {
        XCTAssertFalse(
            ThreadView.shouldApplyCacheSeed(currentReplies: [], seeded: [])
        )
    }

    /// The regression this guards: an optimistic reply is already in
    /// `replies` (current is non-empty) when the post-send refresh calls
    /// `loadReplies()` again — the cache seed must NOT replace it, even
    /// though the cache snapshot itself is non-empty (it just doesn't
    /// contain the reply that was only just sent).
    func test_shouldApplyCacheSeed_nonEmptyCurrent_returnsFalseEvenWithNonEmptySeed() {
        XCTAssertFalse(
            ThreadView.shouldApplyCacheSeed(
                currentReplies: [makeReply(id: "optimistic-1")],
                seeded: [makeReply(id: "cached-1"), makeReply(id: "cached-2")]
            )
        )
    }

    func test_shouldApplyCacheSeed_nonEmptyCurrentAndEmptySeed_returnsFalse() {
        XCTAssertFalse(
            ThreadView.shouldApplyCacheSeed(
                currentReplies: [makeReply(id: "optimistic-1")],
                seeded: []
            )
        )
    }
}

/// **La réponse du fil renvoie la clé de sa COMPOSITION** (#6915).
///
/// Un échec rendait le texte au composeur, et le nouvel appui fabriquait une
/// clé neuve : la copie que le serveur avait peut-être déjà reçue devenait un
/// doublon. `ThreadView.sendReply` passe par `ThreadReplyDispatcher.submit`,
/// que ces témoins jouent avec les mêmes doublures que la conversation.
@MainActor
final class ThreadReplySubmissionTests: XCTestCase {

    private func makeDispatcher(service: MockMessageService, queue: FakeOfflineMessageQueue, online: Bool = true) -> ThreadReplyDispatcher {
        ThreadReplyDispatcher(
            conversationId: "00000000000000000000aa01",
            parentMessageId: "00000000000000000000bb02",
            requiresSeal: { false },
            sendThroughConversation: { _ in .failure(.endToEndUnsealed(.sessionUnavailable)) },
            messageService: service,
            offlineQueue: queue,
            isOnline: { online }
        )
    }

    func test_submit_retryAfterFailure_carriesTheComposedKey() async throws {
        let service = MockMessageService()
        service.sendResults = [.failure(URLError(.networkConnectionLost))]
        let dispatcher = makeDispatcher(service: service, queue: FakeOfflineMessageQueue())
        let composition = ComposedMessageSubmitter()
        var posed: [String] = []

        do {
            _ = try await dispatcher.submit("ça marche", composition: composition) { posed.append($0) }
            XCTFail("l'échec remonte au fil, qui rend le texte au composeur")
        } catch {}
        let outcome = try await dispatcher.submit("ça marche", composition: composition) { posed.append($0) }

        XCTAssertEqual(outcome, .sent)
        XCTAssertEqual(service.sentRequests.map(\.clientMessageId), [posed[0], posed[0]])
        XCTAssertEqual(posed, [posed[0], posed[0]], "la bulle optimiste reprend la même clé")
        XCTAssertEqual(service.sentRequests.last?.replyToId, "00000000000000000000bb02")
    }

    func test_submit_editedReplyAfterFailure_isANewComposition() async throws {
        let service = MockMessageService()
        service.sendResults = [.failure(URLError(.networkConnectionLost))]
        let dispatcher = makeDispatcher(service: service, queue: FakeOfflineMessageQueue())
        let composition = ComposedMessageSubmitter()

        _ = try? await dispatcher.submit("ça marche", composition: composition)
        _ = try await dispatcher.submit("ça marche, merci", composition: composition)

        XCTAssertNotEqual(service.sentRequests[0].clientMessageId, service.sentRequests[1].clientMessageId)
    }

    func test_submit_offline_queuesTheComposedKey() async throws {
        let service = MockMessageService()
        let queue = FakeOfflineMessageQueue()
        let dispatcher = makeDispatcher(service: service, queue: queue, online: false)
        var posed: [String] = []

        let outcome = try await dispatcher.submit("plus tard", composition: ComposedMessageSubmitter()) { posed.append($0) }

        XCTAssertEqual(outcome, .queued)
        let queued = await queue.enqueuedItems
        XCTAssertEqual(queued.map(\.clientMessageId), posed)
    }
}
