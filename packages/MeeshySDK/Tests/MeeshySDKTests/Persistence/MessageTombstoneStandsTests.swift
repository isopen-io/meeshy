import XCTest
import GRDB
@testable import MeeshySDK

/// **Un message supprimé reste supprimé** (#26403).
///
/// Une charge composée AVANT la suppression arrive souvent après elle : le dépôt de l'extension de notification lu à la
/// relance, une page déjà en route, le cache recopié, l'écho d'un envoi, une modification tardive. Chacune rendait son texte
/// à la pierre tombale. Seul `markUndeleted` rétablit un message, ou le serveur quand il n'a jamais accepté la suppression.
final class MessageTombstoneStandsTests: XCTestCase {
    private static let conversationId = "6ac1d2e3f4a5b6c7d8e9f101"
    private static let messageId = "6ac1d2e3f4a5b6c7d8e9f102"

    private func makeActor() throws -> (MessagePersistenceActor, DatabaseQueue) {
        let db = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: db)
        return (MessagePersistenceActor(dbWriter: db), db)
    }

    /// Ce que la passerelle servait avant la suppression : texte, pièce et traduction.
    private func served(_ overrides: [String: Any] = [:]) throws -> APIMessage {
        var json: [String: Any] = [
            "id": Self.messageId, "conversationId": Self.conversationId, "senderId": "sender_1",
            "content": "SECRET-TEXTE", "messageType": "text", "messageSource": "user",
            "createdAt": "2026-12-24T20:00:00.000Z", "updatedAt": "2026-12-24T20:00:00.000Z",
            "attachments": [[
                "id": "att_1", "fileName": "plan.jpg", "originalName": "plan.jpg", "mimeType": "image/jpeg",
                "fileSize": 12, "fileUrl": "https://example.test/plan.jpg",
            ]],
            "translations": [[
                "id": "t_en", "messageId": Self.messageId, "sourceLanguage": "fr",
                "targetLanguage": "en", "translatedContent": "SECRET-TRADUIT",
            ]],
        ]
        overrides.forEach { json[$0.key] = $0.value }
        return try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: JSONSerialization.data(withJSONObject: json))
    }

    private func row(_ db: DatabaseQueue) throws -> MessageRecord {
        try XCTUnwrap(try db.read { try MessageRecord.fetchOne($0, key: Self.messageId) })
    }

    private func assertSilent(_ db: DatabaseQueue, _ said: String, line: UInt = #line) throws {
        let row = try row(db)
        XCTAssertNotNil(row.deletedAt, said, line: line)
        XCTAssertNil(row.content, said, line: line)
        XCTAssertNil(row.attachmentsJson, said, line: line)
        XCTAssertEqual(try db.read { try TranslationRecord.fetchCount($0) }, 0, said, line: line)
    }

    private func deleted() async throws -> (MessagePersistenceActor, DatabaseQueue) {
        let (actor, db) = try makeActor()
        try await actor.upsertFromAPIMessages([try served()])
        try await actor.markDeleted(localId: Self.messageId, deletedAt: Date().addingTimeInterval(-3_600))
        try assertSilent(db, "préalable")
        return (actor, db)
    }

    func test_aPayloadComposedBeforeTheDeletion_neverBringsTheMessageBack() async throws {
        let (actor, db) = try await deleted()
        let version = try row(db).changeVersion

        try await actor.upsertFromAPIMessages([try served()])

        try assertSilent(db, "le dépôt de l'extension, lu à la relance, date d'avant la suppression")
        XCTAssertEqual(try row(db).changeVersion, version, "rien n'a changé : la cellule ne se redessine pas")
    }

    func test_theCachedThread_neverWritesTheTextUnderTheTombstone() async throws {
        let (_, db) = try await deleted()
        let cached = MessagePersistenceActor.IncomingMessageData(
            id: Self.messageId, conversationId: Self.conversationId, senderId: "sender_1", content: "SECRET-TEXTE",
            createdAt: Date(), computedState: .delivered
        )

        let changed = try await db.write { try IncomingBatchReconciler.reconcile([cached], in: $0) }

        try assertSilent(db, "le cache garde l'ancien texte")
        XCTAssertEqual(changed, [])
    }

    func test_aLateEdit_neverWritesTheTextUnderTheTombstone() async throws {
        let (actor, db) = try await deleted()

        try await actor.markEdited(localId: Self.messageId, newContent: "SECRET-CORRIGÉ", editedAt: Date())

        try assertSilent(db, "une modification arrivée après la suppression")
    }

    func test_theEchoOfASend_neverBringsAMessageDeletedMeanwhileBack() async throws {
        let (actor, db) = try await deleted()

        try await actor.updateServerAckedFields(
            localId: Self.messageId, content: "SECRET-TEXTE", attachmentsJson: Data("[]".utf8), reactionsJson: nil,
            pinnedAt: nil, pinnedBy: nil, isEdited: false, editedAt: nil, deletedAt: nil,
            deliveredCount: 1, readCount: 0, deliveredToAllAt: nil, readByAllAt: nil, updatedAt: Date()
        )

        try assertSilent(db, "supprimé avant que l'écho de son envoi n'arrive")
    }

    /// La suppression tombe entre la lecture de la ligne et l'écriture de l'écho : c'est la ligne au moment d'ÉCRIRE qui décide.
    func test_theEchoOfASend_neverOverwritesADeletionThatLandsMeanwhile() async throws {
        let path = FileManager.default.temporaryDirectory.appendingPathComponent("tombstone-\(UUID().uuidString).sqlite").path
        addTeardownBlock { ["", "-wal", "-shm"].forEach { try? FileManager.default.removeItem(atPath: path + $0) } }
        let setup = try DatabaseQueue(path: path)
        try MessageDatabaseMigrations.runAll(on: setup)
        try await MessagePersistenceActor(dbWriter: setup).upsertFromAPIMessages([try served()])
        try setup.close()

        var configuration = Configuration()
        configuration.prepareDatabase { db in
            guard db.configuration.readonly else { return }
            db.trace(options: .profile) { event in
                guard case let .profile(statement, _) = event, statement.sql.contains("FROM \"messages\"") else { return }
                try? DatabaseQueue(path: path).write { other in
                    try other.execute(sql: "UPDATE messages SET deletedAt = ?, content = NULL, attachmentsJson = NULL", arguments: [Date()])
                }
            }
        }
        let pool = try DatabasePool(path: path, configuration: configuration)

        try await MessagePersistenceActor(dbWriter: pool).updateServerAckedFields(
            localId: Self.messageId, content: "SECRET-TEXTE", attachmentsJson: Data("[]".utf8), reactionsJson: nil,
            pinnedAt: nil, pinnedBy: nil, isEdited: false, editedAt: nil, deletedAt: nil,
            deliveredCount: 1, readCount: 0, deliveredToAllAt: nil, readByAllAt: nil, updatedAt: Date()
        )

        let row = try await pool.read { try MessageRecord.fetchOne($0, key: Self.messageId) }
        XCTAssertNotNil(row?.deletedAt)
        XCTAssertNil(row?.content)
        XCTAssertNil(row?.attachmentsJson)
    }

    func test_markUndeleted_thenAPage_bringsTheMessageBack() async throws {
        let (actor, db) = try await deleted()

        try await actor.markUndeleted(localId: Self.messageId)
        try await actor.upsertFromAPIMessages([try served()])

        XCTAssertNil(try row(db).deletedAt)
        XCTAssertEqual(try row(db).content, "SECRET-TEXTE", "une suppression refusée rend le message")
    }

    // MARK: - Une suppression demandée d'ici

    private func asked(_ secondsAgo: TimeInterval) async throws -> (MessagePersistenceActor, DatabaseQueue) {
        let (actor, db) = try makeActor()
        try await actor.upsertFromAPIMessages([try served()])
        try await actor.markDeletedAwaitingConfirmation(localId: Self.messageId, deletedAt: Date().addingTimeInterval(-secondsAgo))
        return (actor, db)
    }

    /// La page partie avant la demande peut arriver avant la réponse : le message ne clignote pas.
    func test_whileTheServerAnswers_aPageDoesNotBringItBack() async throws {
        let (actor, db) = try await asked(5)

        try await actor.upsertFromAPIMessages([try served()])

        XCTAssertNotNil(try row(db).deletedAt)
        XCTAssertNil(try row(db).content)
    }

    /// L'app quittée pendant la demande : le serveur sert toujours le message. L'auteur doit le voir, les autres le lisent.
    func test_neverAccepted_thePageServedLaterBringsItBack() async throws {
        let (actor, db) = try await asked(3_600)

        try await actor.upsertFromAPIMessages([try served()])

        XCTAssertNil(try row(db).deletedAt)
        XCTAssertEqual(try row(db).content, "SECRET-TEXTE")
    }

    /// Conversation chiffrée : la page servie ne peut pas lever la suppression, elle n'écrit donc rien dessous.
    func test_neverAccepted_inASealedConversation_aPageWritesNothingUnderTheTombstone() async throws {
        let db = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: db)
        let actor = MessagePersistenceActor(dbWriter: db, conversationSeals: { _ in true })
        try await actor.upsertFromAPIMessages([try served()])
        try await actor.markDeletedAwaitingConfirmation(localId: Self.messageId, deletedAt: Date().addingTimeInterval(-3_600))

        let before = try row(db)

        try await actor.upsertFromAPIMessages([try served(["content": "SECRET-RESERVI", "attachments": []])])

        let after = try row(db)
        XCTAssertNotNil(after.deletedAt)
        XCTAssertNil(after.content, "un message écrit avant l'activation du chiffrement")
        XCTAssertEqual(after.attachmentsJson, before.attachmentsJson, "la pièce attend la réponse du serveur, telle quelle")
        XCTAssertEqual(after.changeVersion, before.changeVersion)
    }

    func test_acceptedByTheServer_aStalePageNeverBringsItBack() async throws {
        let (actor, db) = try await asked(3_600)
        try await actor.confirmDeletion(localId: Self.messageId)

        try await actor.upsertFromAPIMessages([try served()])

        try assertSilent(db, "la suppression acceptée tient")
    }

    func test_echoedByTheServer_aStalePageNeverBringsItBack() async throws {
        let (actor, db) = try await asked(3_600)
        try await actor.markDeleted(localId: Self.messageId, deletedAt: Date().addingTimeInterval(-3_600))

        try await actor.upsertFromAPIMessages([try served()])

        try assertSilent(db, "l'écho `message:deleted` confirme")
    }

    /// La demande d'un message en clair n'entre pas dans la file du coffre chiffré.
    func test_aClearMessageDeletionAsked_neverReachesTheVaultQueue() async throws {
        let (actor, _) = try await asked(3_600)
        try await actor.confirmDeletion(localId: Self.messageId)

        let pending = try await actor.plaintextErasures.pending()
        XCTAssertEqual(pending, [])
    }

    // MARK: - Ce que le dépôt de l'extension a le droit de rendre

    func test_tombstones_nameTheDeletedMessagesOnly() async throws {
        let (actor, db) = try await deleted()
        try await actor.upsertFromAPIMessages([try served(["id": "6ac1d2e3f4a5b6c7d8e9f103"])])

        let ids = try await MessageTombstones(reading: db).ids(among: [Self.messageId, "6ac1d2e3f4a5b6c7d8e9f103", "inconnu"])

        XCTAssertEqual(ids, [Self.messageId])
    }

    /// Socket coupé un instant : la suppression arrive, jamais le message. Son dépôt ne doit pas se repeindre.
    func test_tombstones_nameAMessageWhoseDeletionCameWithoutIt() async throws {
        let (actor, db) = try makeActor()
        try await actor.markDeleted(localId: Self.messageId, deletedAt: Date())

        let ids = try await MessageTombstones(reading: db).ids(among: [Self.messageId, "inconnu"])

        XCTAssertEqual(ids, [Self.messageId])
    }
}
