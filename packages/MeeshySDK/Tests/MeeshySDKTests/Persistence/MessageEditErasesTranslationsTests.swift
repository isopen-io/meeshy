import XCTest
import GRDB
@testable import MeeshySDK

/// Une modification rend caduques les traductions de l'ANCIEN texte, sur TOUS les chemins : `message:edited` d'une
/// conversation fermée (relais `DependencyContainer.persist` → `markEdited`), rejeu d'une modification arrivée avant
/// sa ligne, édition locale. Sans cela l'hydratation cache-first servait la traduction de l'ancien texte comme celle
/// du nouveau, et gardait en clair ce que l'auteur venait de retirer (adresse, numéro).
final class MessageEditErasesTranslationsTests: XCTestCase {

    private static let messageId = "6ab3e5ac5654dc8abab48f40"
    private static let conversationId = "6ab16c0b67c87be0efa9a50f"

    private func seeded() async throws -> (MessagePersistenceActor, DatabaseQueue) {
        let db = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: db)
        let actor = MessagePersistenceActor(dbWriter: db)
        var record = MessageRecordFactory.make(localId: Self.messageId, conversationId: Self.conversationId)
        record.content = "retrouvons-nous au 12 rue X"
        try await actor.insertOptimistic(record)
        try await actor.saveTranslation(
            TranslationRecord(
                id: "tr_old", messageLocalId: Self.messageId, messageServerId: Self.messageId,
                targetLanguage: "en", translatedContent: "let's meet at 12 X street",
                translationModel: "nllb-200", confidenceScore: 0.9,
                sourceLanguage: "fr", receivedAt: Date()
            )
        )
        let before = try await db.read { try TranslationRecord.fetchCount($0) }
        XCTAssertEqual(before, 1, "précondition")
        return (actor, db)
    }

    func test_markEdited_onAnExistingRow_dropsTheTranslationsOfTheOldText() async throws {
        let (actor, db) = try await seeded()

        try await actor.markEdited(localId: Self.messageId, newContent: "retrouvons-nous demain", editedAt: Date())

        let left = try await db.read { try TranslationRecord.fetchCount($0) }
        XCTAssertEqual(left, 0)
    }

    func test_markEditedLocally_dropsTheTranslationsOfTheOldText() async throws {
        let (actor, db) = try await seeded()

        try await actor.markEditedLocally(localId: Self.messageId, newContent: "retrouvons-nous demain")

        let left = try await db.read { try TranslationRecord.fetchCount($0) }
        XCTAssertEqual(left, 0)
    }

    func test_anEditThatLeavesTheTextUnchanged_keepsTheTranslations() async throws {
        let (actor, db) = try await seeded()

        try await actor.markEdited(localId: Self.messageId, newContent: "retrouvons-nous au 12 rue X", editedAt: Date())

        let left = try await db.read { try TranslationRecord.fetchCount($0) }
        XCTAssertEqual(left, 1, "un écho du même texte ne périme rien")
    }
}
