import XCTest
import GRDB
@testable import Meeshy
import MeeshySDK

/// #24171 — la première peinture d'une conversation lit son régime de chiffrement et sa peau sur
/// `currentConversation`. La ligne qui ouvre l'écran est connue dès la construction : posée tout de suite,
/// elle évite que la liste reconfigure toutes ses cellules une fois les bulles affichées.
@MainActor
final class ConversationViewModelOpeningSeedTests: XCTestCase {

    private let conversationId = "000000000000000000000077"

    private func makePool() throws -> DatabaseQueue {
        let pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
        return pool
    }

    private func makeSUT(pool: DatabaseQueue? = nil, encryptionMode: String? = nil) throws -> ConversationViewModel {
        let pool = try pool ?? makePool()
        let authManager = MockAuthManager()
        authManager.simulateLoggedIn(user: MeeshyUser(
            id: "000000000000000000000099", username: "me", displayName: "Me", systemLanguage: "fr"
        ))
        return ConversationViewModel(
            conversationId: conversationId,
            encryptionMode: encryptionMode,
            authManager: authManager,
            messageService: MockMessageService(),
            conversationService: MockConversationService(),
            reactionService: MockReactionService(),
            reportService: MockReportService(),
            messageSocket: MockMessageSocket(),
            dependencies: ConversationDependencies(
                persistence: MessagePersistenceActor(dbWriter: pool), encryptedEra: ConversationEncryptedEra(memory: EndToEndRegimeMemory(defaults: nil))
            )
        )
    }

    private func makeConversation(id: String, encryptionMode: String? = nil) -> MeeshyConversation {
        MeeshyConversation(id: id, identifier: id, type: .direct, title: "Conv", encryptionMode: encryptionMode)
    }

    func test_seedOpeningConversation_sameId_isReadableSynchronously() throws {
        let sut = try makeSUT()

        ConversationOpeningSeed.seed(conversation: makeConversation(id: conversationId, encryptionMode: "e2ee"), into: sut)

        XCTAssertEqual(sut.currentConversation?.id, conversationId)
        XCTAssertEqual(sut.currentConversation?.encryptionMode, "e2ee")
    }

    func test_seedOpeningConversation_anotherConversation_isIgnored() throws {
        let sut = try makeSUT()

        ConversationOpeningSeed.seed(conversation: makeConversation(id: "000000000000000000000078"), into: sut)

        XCTAssertNil(sut.currentConversation)
    }

    func test_seedOpeningConversation_neverOverwritesAConversationAlreadyHeld() throws {
        let sut = try makeSUT()
        ConversationOpeningSeed.seed(conversation: makeConversation(id: conversationId, encryptionMode: "e2ee"), into: sut)

        ConversationOpeningSeed.seed(conversation: makeConversation(id: conversationId, encryptionMode: nil), into: sut)

        XCTAssertEqual(sut.currentConversation?.encryptionMode, "e2ee")
    }

    // MARK: - La fenêtre préparée au toucher

    private func seedRecords(_ count: Int, into pool: DatabaseQueue) async throws -> [MessageRecord] {
        let conversationId = conversationId
        let base = Date().addingTimeInterval(-3_600)
        let records: [MessageRecord] = (0..<count).map { i in
            var record = MessageStoreObservationHelper.makeRecord(
                localId: "seed-\(i)", conversationId: conversationId,
                senderId: "000000000000000000000002", content: "message \(i)",
                state: .delivered, createdAt: base.addingTimeInterval(TimeInterval(i))
            )
            record.cachedTimeString = MessageRecord.computeTimeString(for: record.createdAt)
            return record
        }
        try await pool.write { db in for record in records { try record.insert(db) } }
        return try await pool.read { db in
            try MessageRecord.filter(Column("conversationId") == conversationId).order(Column("createdAt")).fetchAll(db)
        }
    }

    private func makeWindow(_ records: [MessageRecord], prism: [String], translations: [String: [MessageTranslation]] = [:]) -> ConversationOpeningWindow {
        ConversationOpeningWindow(ownerId: "000000000000000000000099", prism: prism, records: records, translations: translations)
    }

    private func frenchTranslation(of messageId: String) -> MessageTranslation {
        MessageTranslation(
            id: "t-\(messageId)", messageId: messageId, sourceLanguage: "en", targetLanguage: "fr",
            translatedContent: "Bonjour", translationModel: nil, confidenceScore: nil
        )
    }

    func test_seedOpeningWindow_placesBubblesAndTranslationsWithoutReadingTheBase() async throws {
        let pool = try makePool()
        let records = try await seedRecords(3, into: pool)
        let sut = try makeSUT(pool: pool)

        ConversationOpeningSeed.seed(window: makeWindow(records, prism: sut.preferredLanguages, translations: ["seed-1": [frenchTranslation(of: "seed-1")]]), into: sut)

        XCTAssertEqual(sut.messageStore.messages.map(\.localId), ["seed-0", "seed-1", "seed-2"])
        XCTAssertEqual(sut.messageTranslations["seed-1"]?.first?.translatedContent, "Bonjour")
        XCTAssertEqual(sut.messageStore.windowReadsForTesting, 0, "la fenêtre préparée se pose sans relire la base")
    }

    func test_seedOpeningWindow_anotherPrism_isIgnored() async throws {
        let pool = try makePool()
        let records = try await seedRecords(2, into: pool)
        let sut = try makeSUT(pool: pool)

        ConversationOpeningSeed.seed(window: makeWindow(records, prism: ["xx"]), into: sut)

        XCTAssertTrue(sut.messageStore.messages.isEmpty, "préparée pour un autre prisme, la fenêtre servirait d'autres traductions")
    }

    /// L'ouverture dit si sa fenêtre a servi, et sinon pourquoi (#24171) : un lien profond ou une bannière
    /// n'ont pas de doigt posé pour la préparer, et la trace doit le distinguer d'un refus.
    func test_seedOpeningWindow_saysWhetherItServed_andWhyNot() async throws {
        let pool = try makePool()
        let records = try await seedRecords(2, into: pool)
        let sut = try makeSUT(pool: pool)

        XCTAssertEqual(ConversationOpeningSeed.seed(window: makeWindow(records, prism: ["xx"]), into: sut), .otherPrism)
        XCTAssertEqual(ConversationOpeningSeed.seed(window: makeWindow(records, prism: sut.preferredLanguages), into: sut), .served)
        XCTAssertEqual(ConversationOpeningSeed.seed(window: makeWindow(records, prism: sut.preferredLanguages), into: sut), .threadPopulated)
    }

    func test_seedOpeningWindow_endToEndConversation_isIgnored() async throws {
        let pool = try makePool()
        let records = try await seedRecords(2, into: pool)
        let sut = try makeSUT(pool: pool, encryptionMode: "e2ee")

        ConversationOpeningSeed.seed(window: makeWindow(records, prism: sut.preferredLanguages), into: sut)

        XCTAssertTrue(sut.messageStore.messages.isEmpty)
    }

    func test_seededOpening_reachesTheThreadOnStart() async throws {
        let pool = try makePool()
        let records = try await seedRecords(4, into: pool)
        let sut = try makeSUT(pool: pool)
        ConversationOpeningSeed.seed(window: makeWindow(records, prism: sut.preferredLanguages), into: sut)

        sut.start()

        let reached = await MessageStoreObservationHelper.awaitMessagesCount(equals: 4, in: sut)
        XCTAssertTrue(reached, "une fenêtre posée avant l'abonnement doit atteindre le fil")
    }

    func test_seededOpening_thenLoadMessages_neverRepublishesTheSameWindow() async throws {
        let pool = try makePool()
        let records = try await seedRecords(5, into: pool)
        let sut = try makeSUT(pool: pool)
        ConversationOpeningSeed.seed(window: makeWindow(records, prism: sut.preferredLanguages), into: sut)
        sut.start()
        _ = await MessageStoreObservationHelper.awaitMessagesCount(equals: 5, in: sut)
        var publications = 0
        let token = sut.$messages.dropFirst().sink { _ in publications += 1 }
        defer { token.cancel() }

        await sut.loadMessages()
        _ = await MessageStoreObservationHelper.awaitCondition { sut.messageStore.windowReadsForTesting >= 2 }
        _ = await MessageStoreObservationHelper.awaitCondition { publications > 0 }

        XCTAssertEqual(publications, 0, "relue identique, la fenêtre préparée ne se republie pas")
        XCTAssertFalse(sut.isLoadingInitial)
    }
}
