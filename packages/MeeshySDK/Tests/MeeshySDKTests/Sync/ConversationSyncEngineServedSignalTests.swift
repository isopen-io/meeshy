import XCTest
import Combine
import GRDB
@testable import MeeshySDK

/// #24408 — fil FERMÉ : une réaction que la passerelle annonce en clair
/// n'atteint ni le cache ni la table canonique d'une conversation chiffrée de
/// bout en bout. Modèle de menace : serveur compromis. Les événements passent
/// par une file ordonnée : l'événement clair envoyé APRÈS le scellé prouve, en
/// arrivant, que le scellé a été traité.
final class ConversationSyncEngineServedSignalTests: XCTestCase {

    private func makeEngine() throws -> (engine: ConversationSyncEngine, socket: MockMessageSocket, cache: CacheCoordinator) {
        let db = try DatabaseQueue()
        try AppDatabase.runMigrations(on: db)
        let socket = MockMessageSocket()
        let cache = CacheCoordinator(messageSocket: socket, socialSocket: MockSocialSocket(), db: db)
        let engine = ConversationSyncEngine(
            cache: cache, conversationService: MockConversationService(), messageService: MockMessageService(),
            messageSocket: socket, socialSocket: MockSocialSocket(), api: MockAPIClient(), syncDelta: MockSyncDeltaMuet(),
            currentUserId: { "u-me" }
        )
        return (engine, socket, cache)
    }

    private func waitUntil(timeout: TimeInterval = 2, _ condition: () async -> Bool) async -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if await condition() { return true }
            try? await Task.sleep(nanoseconds: 15_000_000)
        }
        return await condition()
    }

    private func reaction(_ messageId: String, in conversationId: String, action: String) -> ReactionUpdateEvent {
        ReactionUpdateEvent(
            messageId: messageId, conversationId: conversationId, participantId: "p-peer", userId: "u-peer",
            emoji: "🔥", action: action, aggregation: nil, timestamp: nil
        )
    }

    private func reached(_ collector: RealtimeMutationCollector, added messageId: String) async -> Bool {
        await collector.mutations.contains {
            if case let .reactionAdded(id, _, _, _, _, _) = $0 { return id == messageId }
            return false
        }
    }

    private func reached(_ collector: RealtimeMutationCollector, removed messageId: String) async -> Bool {
        await collector.mutations.contains {
            if case let .reactionRemoved(id, _, _, _, _, _) = $0 { return id == messageId }
            return false
        }
    }

    func test_reactionAdded_inARememberedEndToEndConversation_reachesNeitherCacheNorStore() async throws {
        let (engine, socket, cache) = try makeEngine()
        let collector = RealtimeMutationCollector()
        engine.realtimeMessagePersistor = { await collector.append($0) }
        engine.conversationSeals = { $0 == "c-sealed" }
        try await cache.messages.save([TestFactories.makeMessage(id: "m-sealed", conversationId: "c-sealed")], for: "c-sealed")
        await engine.startSocketRelay()

        socket.reactionAdded.send(reaction("m-sealed", in: "c-sealed", action: "added"))
        socket.reactionAdded.send(reaction("m-clear", in: "c-clear", action: "added"))

        let clearArrived = await waitUntil { await self.reached(collector, added: "m-clear") }
        XCTAssertTrue(clearArrived, "une conversation lisible par le serveur reçoit toujours ses réactions")
        let sealedArrived = await reached(collector, added: "m-sealed")
        XCTAssertFalse(sealedArrived)
        let cached = await cache.messages.load(for: "c-sealed").snapshot()?.first { $0.id == "m-sealed" }
        XCTAssertEqual(cached?.reactions.map(\.emoji), [])
    }

    func test_reactionRemoved_inARememberedEndToEndConversation_reachesNeitherCacheNorStore() async throws {
        let (engine, socket, cache) = try makeEngine()
        let collector = RealtimeMutationCollector()
        engine.realtimeMessagePersistor = { await collector.append($0) }
        engine.conversationSeals = { $0 == "c-sealed" }
        var held = TestFactories.makeMessage(id: "m-sealed", conversationId: "c-sealed")
        held.reactions = [MeeshyReaction(messageId: "m-sealed", participantId: "u-peer", emoji: "🔥")]
        try await cache.messages.save([held], for: "c-sealed")
        await engine.startSocketRelay()

        socket.reactionRemoved.send(reaction("m-sealed", in: "c-sealed", action: "removed"))
        socket.reactionRemoved.send(reaction("m-clear", in: "c-clear", action: "removed"))

        let clearArrived = await waitUntil { await self.reached(collector, removed: "m-clear") }
        XCTAssertTrue(clearArrived)
        let sealedArrived = await reached(collector, removed: "m-sealed")
        XCTAssertFalse(sealedArrived)
        let cached = await cache.messages.load(for: "c-sealed").snapshot()?.first { $0.id == "m-sealed" }
        XCTAssertEqual(cached?.reactions.map(\.emoji), ["🔥"], "la réaction posée par un signal authentifié reste")
    }

    func test_reactionAdded_inAConversationTheListServesEndToEnd_isRefused_serverModePasses() async throws {
        let (engine, socket, cache) = try makeEngine()
        let collector = RealtimeMutationCollector()
        engine.realtimeMessagePersistor = { await collector.append($0) }
        var sealed = TestFactories.makeConversation(id: "c-sealed")
        sealed.encryptionMode = "e2ee"
        var server = TestFactories.makeConversation(id: "c-server")
        server.encryptionMode = "server"
        try await cache.conversations.save([sealed, server], for: "list")
        await engine.startSocketRelay()

        socket.reactionAdded.send(reaction("m-sealed", in: "c-sealed", action: "added"))
        socket.reactionAdded.send(reaction("m-server", in: "c-server", action: "added"))

        let serverArrived = await waitUntil { await self.reached(collector, added: "m-server") }
        XCTAssertTrue(serverArrived, "le mode server reste lisible par la passerelle")
        let sealedArrived = await reached(collector, added: "m-sealed")
        XCTAssertFalse(sealedArrived)
    }

    func test_reactionAdded_onASealedCachedMessageOfAnUnlearnedConversation_leavesItsCacheUntouched() async throws {
        let (engine, socket, cache) = try makeEngine()
        var sealed = TestFactories.makeMessage(id: "m-sealed", conversationId: "c-unknown")
        sealed.isEncrypted = true
        sealed.encryptionMode = "e2ee"
        let open = TestFactories.makeMessage(id: "m-open", conversationId: "c-unknown")
        try await cache.messages.save([sealed, open], for: "c-unknown")
        await engine.startSocketRelay()

        socket.reactionAdded.send(reaction("m-sealed", in: "c-unknown", action: "added"))
        socket.reactionAdded.send(reaction("m-open", in: "c-unknown", action: "added"))

        let openPatched = await waitUntil {
            await cache.messages.load(for: "c-unknown").snapshot()?.first { $0.id == "m-open" }?.reactions.isEmpty == false
        }
        XCTAssertTrue(openPatched)
        let cached = await cache.messages.load(for: "c-unknown").snapshot()?.first { $0.id == "m-sealed" }
        XCTAssertEqual(cached?.reactions.map(\.emoji), [])
    }

    func test_reactionSynced_neverRewritesASealedCachedMessage() async throws {
        let (engine, socket, cache) = try makeEngine()
        engine.conversationSeals = { $0 == "c-sealed" }
        try await cache.messages.save([TestFactories.makeMessage(id: "m-sealed", conversationId: "c-sealed")], for: "c-sealed")
        try await cache.messages.save([TestFactories.makeMessage(id: "m-clear", conversationId: "c-clear")], for: "c-clear")
        await engine.startSocketRelay()
        let forged = [ReactionAggregationEvent(emoji: "🔥", count: 1, participantIds: ["p-peer"], hasCurrentUser: nil)]

        socket.reactionSynced.send(ReactionSyncEvent(messageId: "m-sealed", reactions: forged, totalCount: 1, userReactions: nil))
        socket.reactionSynced.send(ReactionSyncEvent(messageId: "m-clear", reactions: forged, totalCount: 1, userReactions: nil))

        let clearSynced = await waitUntil {
            await cache.messages.load(for: "c-clear").snapshot()?.first { $0.id == "m-clear" }?.reactions.isEmpty == false
        }
        XCTAssertTrue(clearSynced)
        let cached = await cache.messages.load(for: "c-sealed").snapshot()?.first { $0.id == "m-sealed" }
        XCTAssertEqual(cached?.reactions.map(\.emoji), [])
    }
}
