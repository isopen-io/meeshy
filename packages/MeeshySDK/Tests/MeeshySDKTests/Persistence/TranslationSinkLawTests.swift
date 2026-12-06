import XCTest
import GRDB
@testable import MeeshySDK

/// La loi de `MessageEnrichmentLaw` se tient DANS le puits : un appel direct à `saveTranslation` sur une ligne qui ne
/// garde plus son contenu en clair n'écrit rien, sans qu'aucun appelant n'ait à penser à consulter la loi.
final class TranslationSinkLawTests: XCTestCase {

    private func translation(for id: String) -> TranslationRecord {
        TranslationRecord(
            id: "tr_\(id)", messageLocalId: id, messageServerId: id,
            targetLanguage: "fr", translatedContent: "clair",
            translationModel: "nllb-200", confidenceScore: 0.9,
            sourceLanguage: "en", receivedAt: Date()
        )
    }

    private func makeActor() throws -> (MessagePersistenceActor, DatabaseQueue) {
        let db = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: db)
        return (MessagePersistenceActor(dbWriter: db), db)
    }

    func test_saveTranslation_onAnOpenedViewOnce_writesNothing() async throws {
        let (actor, db) = try makeActor()
        var record = MessageRecordFactory.make(localId: "vo_1", conversationId: "conv_sink")
        record.sealAsOpenedViewOnce(at: Date())
        try await actor.insertOptimistic(record)

        try await actor.saveTranslation(translation(for: "vo_1"))

        let count = try await db.read { try TranslationRecord.fetchCount($0) }
        XCTAssertEqual(count, 0)
    }

    func test_saveTranslation_onAnOrdinaryRow_isWritten() async throws {
        let (actor, db) = try makeActor()
        try await actor.insertOptimistic(MessageRecordFactory.make(localId: "ord_1", conversationId: "conv_sink"))

        try await actor.saveTranslation(translation(for: "ord_1"))

        let count = try await db.read { try TranslationRecord.fetchCount($0) }
        XCTAssertEqual(count, 1)
    }

    func test_saveTranslation_beforeItsRow_isWrittenAsIs() async throws {
        let (actor, db) = try makeActor()

        try await actor.saveTranslation(translation(for: "pas_encore"))

        let count = try await db.read { try TranslationRecord.fetchCount($0) }
        XCTAssertEqual(count, 1, "l'attente d'une ligne se joue dans MessageEnrichmentWriter, pas dans le puits")
    }
}
