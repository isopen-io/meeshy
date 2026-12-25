import XCTest
import Combine
import GRDB
@testable import MeeshySDK

/// **Ni le cache de fil ni le cache de traductions ne gardent ce que la base a
/// effacé** (#19305).
///
/// `cache.messages` (L2) et `translation_cache` (24 h) sont deux copies du
/// contenu sur le disque, à côté de la base canonique. Une vue unique ouverte
/// sur un autre appareil y gardait son texte et ses pièces ; une pierre tombale
/// y gardait ses transcriptions ; leurs traductions survivaient jusqu'à 24 h et
/// pouvaient être resservies par l'aperçu ou le fil.
final class ConversationSyncEngineContentErasureTests: XCTestCase {

    private static let reader = "6ac1d2e3f4a5b6c7d8e9f0aa"
    private static let conversationId = "c-erase"
    private static let messageId = "m-erase"

    private func makeEngine() throws -> (ConversationSyncEngine, MockMessageSocket, CacheCoordinator, DatabaseQueue) {
        let db = try DatabaseQueue()
        try AppDatabase.runMigrations(on: db)
        let socket = MockMessageSocket()
        let cache = CacheCoordinator(messageSocket: socket, socialSocket: MockSocialSocket(), db: db)
        let engine = ConversationSyncEngine(
            cache: cache,
            conversationService: MockConversationService(),
            messageService: MockMessageService(),
            messageSocket: socket,
            socialSocket: MockSocialSocket(),
            api: MockAPIClient(),
            syncDelta: MockSyncDeltaMuet(),
            currentUserId: { Self.reader }
        )
        return (engine, socket, cache, db)
    }

    private func seed(
        _ cache: CacheCoordinator, messageIds: [String] = [ConversationSyncEngineContentErasureTests.messageId],
        flags: MessageEffectFlags = []
    ) async throws {
        let messages = messageIds.map { id -> MeeshyMessage in
            var message = TestFactories.makeMessage(id: id, conversationId: Self.conversationId, content: "SECRET-TEXTE")
            var piece = MeeshyMessageAttachment(id: "att-\(id)", mimeType: "audio/mp4")
            piece.transcription = .init(text: "SECRET-TRANSCRIT", language: "fr", confidence: nil,
                                        durationMs: nil, speakerCount: nil, segments: nil)
            message.attachments = [piece]
            message.effects.flags = flags
            return message
        }
        try await cache.messages.save(messages, for: Self.conversationId)
        for id in messageIds {
            await cache.cacheTranslation(TranslationEvent(messageId: id, translations: [TranslationData(
                id: "tr-\(id)", messageId: id, sourceLanguage: "fr", targetLanguage: "en",
                translatedContent: "SECRET-TRADUIT", translationModel: "nllb"
            )]))
        }
    }

    private func cached(_ cache: CacheCoordinator, _ id: String = ConversationSyncEngineContentErasureTests.messageId) async -> MeeshyMessage? {
        await cache.messages.load(for: Self.conversationId).snapshot()?.first { $0.id == id }
    }

    private func translationRows(_ db: DatabaseQueue, _ id: String = ConversationSyncEngineContentErasureTests.messageId) throws -> Int {
        try db.read { try TranslationCacheRecord.filter(Column("messageId") == id).fetchCount($0) }
    }

    private func waitUntil(timeout: TimeInterval = 2, _ condition: () async -> Bool) async -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if await condition() { return true }
            try? await Task.sleep(nanoseconds: 15_000_000)
        }
        return await condition()
    }

    private func assertErased(_ cache: CacheCoordinator, _ db: DatabaseQueue, file: StaticString = #filePath, line: UInt = #line) async throws {
        let erased = await waitUntil {
            guard let message = await cached(cache) else { return false }
            return message.content.isEmpty && message.attachments.isEmpty
        }
        XCTAssertTrue(erased, "le cache de fil ne garde ni texte, ni pièce, ni transcription", file: file, line: line)
        let translation = await cache.cachedTranslations(for: Self.messageId)
        XCTAssertNil(translation, "la traduction ne se resert plus depuis la mémoire", file: file, line: line)
        XCTAssertEqual(try translationRows(db), 0, "ni depuis la table translation_cache", file: file, line: line)
    }

    func test_viewOnceOpenedOnAnotherDeviceOfTheReader_erasesBothCaches() async throws {
        let (engine, socket, cache, db) = try makeEngine()
        try await seed(cache)
        await engine.startSocketRelay()

        socket.messageConsumed.send(MessageConsumedEvent(
            messageId: Self.messageId, conversationId: Self.conversationId, userId: Self.reader,
            viewOnceCount: 1, maxViewOnceCount: 1, isFullyConsumed: true
        ))

        try await assertErased(cache, db)
        let opened = await cached(cache)?.viewOnceOpenedAt
        XCTAssertNotNil(opened, "la bulle du cache dit « déjà ouvert »")
    }

    func test_viewOnceOpenedBySomeoneElse_keepsTheReaderCopy() async throws {
        let (engine, socket, cache, db) = try makeEngine()
        try await seed(cache)
        await engine.startSocketRelay()

        socket.messageConsumed.send(MessageConsumedEvent(
            messageId: Self.messageId, conversationId: Self.conversationId, userId: "un-autre-lecteur",
            viewOnceCount: 1, maxViewOnceCount: 3, isFullyConsumed: false
        ))
        try? await Task.sleep(nanoseconds: 200_000_000)

        let content = await cached(cache)?.content
        XCTAssertEqual(content, "SECRET-TEXTE", "ce qu'un autre ouvre ne retire rien chez moi")
        XCTAssertEqual(try translationRows(db), 1)
    }

    func test_viewOncePurgedByTheServer_erasesBothCaches() async throws {
        let (engine, socket, cache, db) = try makeEngine()
        try await seed(cache)
        await engine.startSocketRelay()

        socket.viewOncePurged.send(ViewOncePurgedEvent(messageId: Self.messageId, conversationId: Self.conversationId))

        try await assertErased(cache, db)
    }

    func test_deletedMessage_erasesBothCaches() async throws {
        let (engine, socket, cache, db) = try makeEngine()
        try await seed(cache)
        await engine.startSocketRelay()

        socket.messageDeleted.send(MessageDeletedEvent(messageId: Self.messageId, conversationId: Self.conversationId))

        try await assertErased(cache, db)
        let deletedAt = await cached(cache)?.deletedAt
        XCTAssertNotNil(deletedAt)
    }

    func test_expiredMessage_erasesBothCaches() async throws {
        let (engine, socket, cache, db) = try makeEngine()
        try await seed(cache, flags: .ephemeral)
        await engine.startSocketRelay()

        socket.messageExpired.send(MessageExpiredEvent(messageId: Self.messageId, conversationId: Self.conversationId))

        try await assertErased(cache, db)
    }

    func test_anOrdinaryNeighbour_keepsItsTranslations() async throws {
        let (engine, socket, cache, db) = try makeEngine()
        try await seed(cache, messageIds: [Self.messageId, "m-voisin"])
        await engine.startSocketRelay()

        socket.messageDeleted.send(MessageDeletedEvent(messageId: Self.messageId, conversationId: Self.conversationId))
        try await assertErased(cache, db)

        let neighbour = await cache.cachedTranslations(for: "m-voisin")
        XCTAssertEqual(neighbour?.first?.translatedContent, "SECRET-TRADUIT", "le Prisme hors ligne du voisin reste")
        XCTAssertEqual(try translationRows(db, "m-voisin"), 1)
    }
}
