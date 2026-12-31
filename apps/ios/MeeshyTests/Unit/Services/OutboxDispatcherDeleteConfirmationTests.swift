import XCTest
import GRDB
import MeeshySDK
@testable import Meeshy

/// **Une suppression « pour tous » partie par la file se confirme comme en ligne** (#26912, reste de #26403).
///
/// Sans réponse connue, une suppression demandée d'ici ne protège plus sa ligne au-delà de 120 s : la première page
/// composée avant elle rendait le texte à son auteur, alors que le serveur l'avait acceptée.
@MainActor
final class OutboxDispatcherDeleteConfirmationTests: XCTestCase {
    private let conversationId = "6ac1d2e3f4a5b6c7d8e9f201"
    private let messageId = "6ac1d2e3f4a5b6c7d8e9f202"
    private let text = "SECRET-TEXTE"

    private struct Rig {
        let db: DatabaseQueue
        let persistence: MessagePersistenceActor
        let service: MockMessageService

        var dispatcher: OutboxDispatcher {
            let persistence = persistence
            return OutboxDispatcher(messageService: service, persistence: { persistence })
        }
    }

    private func open(_ db: DatabaseQueue, answering result: Result<Void, Error> = .success(())) throws -> Rig {
        try MessageDatabaseMigrations.runAll(on: db)
        let service = MockMessageService()
        service.deleteResult = result
        return Rig(db: db, persistence: MessagePersistenceActor(dbWriter: db), service: service)
    }

    /// Ce que la passerelle servait avant la suppression.
    private func served() throws -> APIMessage {
        try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: JSONSerialization.data(withJSONObject: [
            "id": messageId, "conversationId": conversationId, "senderId": "sender_1", "content": text,
            "messageType": "text", "messageSource": "user",
            "createdAt": "2026-12-24T20:00:00.000Z", "updatedAt": "2026-12-24T20:00:00.000Z",
        ]))
    }

    /// Message reçu, puis supprimé pour tous hors ligne il y a une heure.
    private func deletedOffline(_ rig: Rig) async throws {
        try await rig.persistence.upsertFromAPIMessages([try served()])
        try await rig.persistence.markDeletedAwaitingConfirmation(
            localId: messageId, deletedAt: Date().addingTimeInterval(-3_600)
        )
    }

    private func deletion(of target: String? = nil, clientMessageId: String? = nil) throws -> OutboxRecord {
        let target = target ?? messageId
        let payload = OfflineDeletePayload(
            messageId: target, clientMessageId: clientMessageId ?? target, conversationId: conversationId
        )
        return OutboxRecord(
            id: "ofqd_\(target)", kind: .deleteMessage, conversationId: conversationId,
            clientMessageId: payload.clientMessageId, payload: try JSONEncoder().encode(payload)
        )
    }

    private func assertSilent(_ db: DatabaseQueue, _ said: String, line: UInt = #line) async throws {
        let id = messageId
        let row = try await db.read { try MessageRecord.filter(Column("serverId") == id).fetchOne($0) }
        XCTAssertNotNil(try XCTUnwrap(row, line: line).deletedAt, said, line: line)
        XCTAssertNil(row?.content, said, line: line)
    }

    private func assertReadable(_ db: DatabaseQueue, _ said: String, line: UInt = #line) async throws {
        let id = messageId
        let row = try await db.read { try MessageRecord.filter(Column("serverId") == id).fetchOne($0) }
        XCTAssertNil(try XCTUnwrap(row, line: line).deletedAt, said, line: line)
        XCTAssertEqual(row?.content, text, said, line: line)
    }

    // MARK: - Acceptée

    func test_acceptedReplay_aStalePageAndALateEditNeverBringTheTextBack() async throws {
        let rig = try open(DatabaseQueue())
        try await deletedOffline(rig)

        try await rig.dispatcher.dispatch(deletion())
        try await rig.persistence.upsertFromAPIMessages([try served()])
        try await rig.persistence.markEdited(localId: messageId, newContent: "SECRET-CORRIGÉ", editedAt: Date())

        XCTAssertEqual(rig.service.lastDeleteMessageId, messageId)
        try await assertSilent(rig.db, "la suppression acceptée tient au-delà de 120 s")
    }

    func test_acceptedReplay_theTextStaysGoneAfterARelaunch() async throws {
        let path = FileManager.default.temporaryDirectory.appendingPathComponent("delete-\(UUID().uuidString).sqlite").path
        addTeardownBlock { ["", "-wal", "-shm"].forEach { try? FileManager.default.removeItem(atPath: path + $0) } }
        let before = try open(DatabaseQueue(path: path))
        try await deletedOffline(before)
        try await before.dispatcher.dispatch(deletion())
        try before.db.close()

        let after = try open(DatabaseQueue(path: path))
        try await after.persistence.upsertFromAPIMessages([try served()])

        try await assertSilent(after.db, "la réponse du serveur survit à la relance")
    }

    /// Au retour du réseau, la page et le rejeu partent ensemble : la page peut avoir déjà rendu le texte.
    func test_acceptedReplay_removesATextAPageBroughtBackMeanwhile() async throws {
        let rig = try open(DatabaseQueue())
        try await deletedOffline(rig)
        try await rig.persistence.upsertFromAPIMessages([try served()])
        try await assertReadable(rig.db, "préalable : la page est arrivée pendant le rejeu")

        try await rig.dispatcher.dispatch(deletion())
        try await rig.persistence.upsertFromAPIMessages([try served()])

        try await assertSilent(rig.db, "le serveur a accepté : le texte repart")
    }

    // MARK: - Déjà supprimé côté serveur

    func test_alreadyDeletedOnTheServer_isAConfirmation() async throws {
        let gone: [MeeshyError] = [
            .server(statusCode: 404, message: "Message not found"), .server(statusCode: 410, message: "Gone"),
        ]
        for answer in gone {
            let rig = try open(DatabaseQueue(), answering: .failure(answer))
            try await deletedOffline(rig)

            try await rig.dispatcher.dispatch(deletion())
            try await rig.persistence.upsertFromAPIMessages([try served()])

            try await assertSilent(rig.db, "\(answer)")
        }
    }

    // MARK: - Refusée

    func test_refusedReplay_isDeadLettered_andTheServedMessageComesBack() async throws {
        let refusals: [MeeshyError] = [
            .forbidden(reason: "Vous n'êtes pas autorisé à supprimer ce message", body: nil),
            .server(statusCode: 404, message: "Route DELETE:/api/v1/conversations/c/messages/m not found"),
            .server(statusCode: 404, message: "Conversation not found"),
        ]
        for refusal in refusals {
            let rig = try open(DatabaseQueue(), answering: .failure(refusal))
            try await deletedOffline(rig)
            let row = try deletion()
            try await rig.db.write { try row.insert($0) }

            await OutboxFlusher(pool: rig.db, dispatcher: rig.dispatcher).flush()
            let status = try await rig.db.read { try OutboxRecord.fetchOne($0, key: row.id)?.status }
            XCTAssertEqual(status, .exhausted, "\(refusal)")
            try await rig.persistence.upsertFromAPIMessages([try served()])

            try await assertReadable(rig.db, "les autres le lisent encore, l'auteur doit le voir : \(refusal)")
        }
    }

    // MARK: - Supprimé pendant son envoi

    private func sentWhileDeleted(_ rig: Rig, cid: String, acknowledged: Bool) async throws {
        try await rig.persistence.insertOptimistic(SendingRowFixture.record(localId: cid, conversationId: conversationId))
        try await rig.persistence.markDeletedAwaitingConfirmation(localId: cid, deletedAt: Date().addingTimeInterval(-3_600))
        guard acknowledged else { return }
        _ = try await rig.persistence.applyEvent(localId: cid, event: .serverAck(serverId: messageId, at: Date()))
    }

    /// La suppression posée pendant l'envoi ne connaît que l'id local ; l'envoi, passé devant elle, a appris l'id du serveur.
    func test_deletedWhileItsSendWasLeaving_deletesTheServerMessage() async throws {
        let rig = try open(DatabaseQueue())
        let cid = ClientMessageId.generate()
        try await sentWhileDeleted(rig, cid: cid, acknowledged: true)

        try await rig.dispatcher.dispatch(deletion(of: cid))
        try await rig.persistence.upsertFromAPIMessages([try served()])

        XCTAssertEqual(rig.service.lastDeleteMessageId, messageId)
        try await assertSilent(rig.db, "supprimé pendant son envoi")
    }

    /// Un id local inconnu du serveur : son 404 ne dit rien du message.
    func test_notFoundOnALocalId_neverConfirms() async throws {
        let rig = try open(DatabaseQueue(), answering: .failure(MeeshyError.server(statusCode: 404, message: "Message not found")))
        let cid = ClientMessageId.generate()
        try await sentWhileDeleted(rig, cid: cid, acknowledged: false)

        do {
            try await rig.dispatcher.dispatch(deletion(of: cid))
            XCTFail("un 404 sur un id local reste un refus")
        } catch MeeshyError.server(let statusCode, _) {
            XCTAssertEqual(statusCode, 404)
        }
    }
}
