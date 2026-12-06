import XCTest
import GRDB
@testable import MeeshySDK

/// Une traduction se range sous l'identifiant SERVEUR du message ; la ligne d'un message envoyé d'ici garde son
/// `localId` optimiste `cid_*`. Retirer la ligne (« Supprimer pour moi », masquage venu d'un autre appareil,
/// victimes d'une citation purgée) doit retirer AUSSI la traduction rangée sous l'identifiant serveur — sinon le
/// clair d'un message disparu reste en base, orphelin, jamais collecté.
final class MessageChildRowsServerIdTests: XCTestCase {

    private func makeActor() throws -> (MessagePersistenceActor, DatabaseQueue) {
        let db = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: db)
        return (MessagePersistenceActor(dbWriter: db), db)
    }

    private func seededOwnMessage() async throws -> (MessagePersistenceActor, DatabaseQueue) {
        let (actor, db) = try makeActor()
        var record = MessageRecordFactory.make(localId: "cid_1", conversationId: "conv_own")
        record.serverId = "srv_1"
        try await actor.insertOptimistic(record)
        try await actor.saveTranslation(
            TranslationRecord(
                id: "tr_srv", messageLocalId: "srv_1", messageServerId: "srv_1",
                targetLanguage: "fr", translatedContent: "rendez-vous 22 h",
                translationModel: "nllb-200", confidenceScore: 0.9,
                sourceLanguage: "en", receivedAt: Date()
            )
        )
        let before = try await db.read { try TranslationRecord.fetchCount($0) }
        XCTAssertEqual(before, 1, "précondition : la traduction est rangée sous l'identifiant serveur")
        return (actor, db)
    }

    func test_purgeMessages_ofAnOwnOptimisticRow_dropsTheTranslationFiledUnderTheServerId() async throws {
        let (actor, db) = try await seededOwnMessage()

        try await actor.purgeMessages(ids: ["cid_1"])

        let left = try await db.read { try TranslationRecord.fetchCount($0) }
        XCTAssertEqual(left, 0, "la traduction d'un message supprimé pour moi ne survit pas à sa ligne")
    }

    func test_purgeMessages_leavesTheTranslationOfAnotherMessage() async throws {
        let (actor, db) = try await seededOwnMessage()
        try await actor.insertOptimistic(MessageRecordFactory.make(localId: "autre", conversationId: "conv_own"))
        try await actor.saveTranslation(
            TranslationRecord(
                id: "tr_autre", messageLocalId: "autre", messageServerId: nil,
                targetLanguage: "en", translatedContent: "Hello",
                translationModel: "nllb-200", confidenceScore: 0.9,
                sourceLanguage: "fr", receivedAt: Date()
            )
        )

        try await actor.purgeMessages(ids: ["cid_1"])

        let left = try await db.read { try TranslationRecord.fetchAll($0).map(\.id) }
        XCTAssertEqual(left, ["tr_autre"])
    }
}
