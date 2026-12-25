import XCTest
import GRDB
@testable import MeeshySDK

/// **Une pierre tombale ne garde rien de ce que son message disait** (#19305).
///
/// `markDeleted` vidait `content` et gardait à côté les URL, légendes et
/// transcriptions des pièces, et les traductions : la ligne « Message supprimé »
/// portait encore son texte sous une autre forme. Une vue unique détruite par le
/// serveur gardait ses traductions. Les témoins passent par l'acteur réel et
/// relisent la base.
final class MessageTombstoneErasureTests: XCTestCase {

    private static let conversationId = "6ac1d2e3f4a5b6c7d8e9f001"
    private static let messageId = "6ac1d2e3f4a5b6c7d8e9f002"

    private func makeActor() throws -> (MessagePersistenceActor, DatabaseQueue) {
        let db = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: db)
        return (MessagePersistenceActor(dbWriter: db), db)
    }

    private func apiMessage(viewOnce: Bool = false, ephemeral: Bool = false) throws -> APIMessage {
        let piece: [String: Any] = [
            "id": "att_vocal", "fileName": "vocal.m4a", "originalName": "vocal.m4a",
            "mimeType": "audio/mp4", "fileSize": 2048, "fileUrl": "https://example.test/vocal.m4a",
            "transcription": ["text": "SECRET-TRANSCRIT", "language": "fr"],
        ]
        let json: [String: Any] = [
            "id": Self.messageId, "conversationId": Self.conversationId, "senderId": "sender_1",
            "content": "SECRET-TEXTE", "messageType": "audio", "messageSource": "user",
            "effectFlags": viewOnce ? 4 : ephemeral ? 1 : 0, "isViewOnce": viewOnce,
            "createdAt": "2026-11-20T08:00:00.000Z", "updatedAt": "2026-11-20T08:00:00.000Z",
            "attachments": [piece],
            "translations": [[
                "id": "t_en", "messageId": Self.messageId, "sourceLanguage": "fr",
                "targetLanguage": "en", "translatedContent": "SECRET-TRADUIT",
            ]],
        ]
        let data = try JSONSerialization.data(withJSONObject: json)
        return try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: data)
    }

    private func row(_ db: DatabaseQueue) throws -> MessageRecord {
        try XCTUnwrap(try db.read { try MessageRecord.fetchOne($0, key: Self.messageId) })
    }

    private func translationCount(_ db: DatabaseQueue) throws -> Int {
        try db.read { try TranslationRecord.fetchCount($0) }
    }

    private func seeded(
        viewOnce: Bool = false, ephemeral: Bool = false
    ) async throws -> (MessagePersistenceActor, DatabaseQueue) {
        let (actor, db) = try makeActor()
        try await actor.upsertFromAPIMessages([try apiMessage(viewOnce: viewOnce, ephemeral: ephemeral)])
        XCTAssertNotNil(try row(db).attachmentsJson, "préalable : la pièce est en base")
        XCTAssertEqual(try translationCount(db), 1, "préalable : la traduction est en base")
        return (actor, db)
    }

    func test_markDeleted_announced_erasesPiecesAndTranslations() async throws {
        let (actor, db) = try await seeded()

        try await actor.markDeleted(localId: Self.messageId, deletedAt: Date())

        let tombstone = try row(db)
        XCTAssertNotNil(tombstone.deletedAt)
        XCTAssertNil(tombstone.attachmentsJson, "ni URL, ni légende, ni transcription sous une pierre tombale")
        XCTAssertEqual(try translationCount(db), 0, "la traduction d'un message supprimé ne reste pas sur le disque")
    }

    func test_markDeleted_expired_erasesPiecesAndTranslations() async throws {
        let (actor, db) = try await seeded(ephemeral: true)

        try await actor.markDeleted(localId: Self.messageId, deletedAt: Date(), expired: true)

        XCTAssertNil(try row(db).attachmentsJson)
        XCTAssertEqual(try translationCount(db), 0, "un éphémère échu ne garde pas sa traduction")
    }

    func test_markDeleted_byServer_onAViewOnce_alsoErasesTheTranslations() async throws {
        let (actor, db) = try await seeded(viewOnce: true)

        try await actor.markDeleted(localId: Self.messageId, deletedAt: Date(), sparingOpenedViewOnce: true)

        XCTAssertNotNil(try row(db).viewOnceOpenedAt)
        XCTAssertEqual(try translationCount(db), 0, "une vue unique détruite par le serveur ne garde pas sa traduction")
    }

    func test_deletionAwaitingConfirmation_keepsThePieceUntilTheServerAccepts() async throws {
        let (actor, db) = try await seeded()

        try await actor.markDeletedAwaitingConfirmation(localId: Self.messageId, deletedAt: Date())

        XCTAssertNotNil(try row(db).attachmentsJson, "une suppression refusée doit pouvoir rendre la pièce")

        try await actor.confirmDeletion(localId: Self.messageId)

        XCTAssertNil(try row(db).attachmentsJson, "acceptée, la suppression emporte la pièce")
        XCTAssertEqual(try translationCount(db), 0)
    }

    func test_anOrdinaryMessage_keepsItsPiecesAndTranslations() async throws {
        let (actor, db) = try await seeded()

        try await actor.markViewOnceOpened(localId: "un-autre-message")

        XCTAssertNotNil(try row(db).attachmentsJson)
        XCTAssertEqual(try translationCount(db), 1, "le Prisme hors ligne d'un message ordinaire reste intact")
    }
}
