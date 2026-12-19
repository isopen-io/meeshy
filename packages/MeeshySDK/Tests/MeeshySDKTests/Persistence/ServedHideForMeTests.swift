import XCTest
import GRDB
@testable import MeeshySDK

/// #24493 — `message:hidden-for-me` est annoncé par la passerelle : aucun
/// appareil ne le signe. Modèle de menace : serveur compromis qui l'annonce
/// pour faire supprimer la ligne locale d'un message chiffré de bout en bout,
/// seule adresse de son clair au coffre. Une ligne scellée se masque ; une
/// ligne en clair, que la passerelle sait resservir, part comme avant.
final class ServedHideForMeTests: XCTestCase {
    private let conversationId = "6ab16c0b67c87be0efa9a52a"

    private func makeActor() throws -> (actor: MessagePersistenceActor, queue: DatabaseQueue) {
        let queue = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: queue)
        return (MessagePersistenceActor(dbWriter: queue, currentUserId: "u-me"), queue)
    }

    private func row(_ id: String, isEncrypted: Bool, mode: String?, content: String) -> MessageRecord {
        var record = MessageRecordFactory.make(
            localId: id, conversationId: conversationId, senderId: "u-peer", content: content, state: .sent
        )
        record.serverId = id
        record.isEncrypted = isEncrypted
        record.encryptionMode = mode
        return record
    }

    private func sealedRow(_ id: String) -> MessageRecord {
        row(id, isEncrypted: true, mode: E2EEWire.mode, content: E2EEWire.contentPlaceholder)
    }

    private func seed(_ records: [MessageRecord], in queue: DatabaseQueue) async throws {
        try await queue.write { db in
            for record in records { try record.insert(db) }
        }
    }

    private func fetch(_ id: String, in queue: DatabaseQueue) async throws -> MessageRecord? {
        try await queue.read { db in try MessageRecord.fetchOne(db, key: id) }
    }

    func test_hideForMe_ligneScellee_masqueSansSupprimerLaLigneNiLeClair() async throws {
        let (actor, queue) = try makeActor()
        try await seed([sealedRow("srv_1")], in: queue)

        try await ServedSignalStore(persistence: actor).hideForMe(ids: ["srv_1"])

        let kept = try await fetch("srv_1", in: queue)
        XCTAssertNotNil(kept, "la ligne reste : elle est l'adresse du clair au coffre")
        XCTAssertNotNil(kept?.deletedAt, "la bulle se masque")
        let queued = try await actor.plaintextErasures.pending()
        XCTAssertEqual(queued, [], "une annonce non signée ne vide pas le coffre")
        let erased = try await actor.plaintextErasures.isErased("srv_1")
        XCTAssertFalse(erased)
    }

    func test_hideForMe_ligneScelleeServieSansSonMode_resteEnBase() async throws {
        let (actor, queue) = try makeActor()
        try await seed([row("srv_2", isEncrypted: true, mode: nil, content: E2EEWire.contentPlaceholder)], in: queue)

        try await ServedSignalStore(persistence: actor).hideForMe(ids: ["srv_2"])

        let kept = try await fetch("srv_2", in: queue)
        XCTAssertNotNil(kept)
    }

    func test_hideForMe_ligneEnClair_partSansPierreTombale() async throws {
        let (actor, queue) = try makeActor()
        try await seed([row("srv_3", isEncrypted: false, mode: nil, content: "bonjour")], in: queue)

        try await ServedSignalStore(persistence: actor).hideForMe(ids: ["srv_3"])

        let gone = try await fetch("srv_3", in: queue)
        XCTAssertNil(gone)
    }

    func test_hideForMe_lotMele_neRetireQueLesLignesEnClair() async throws {
        let (actor, queue) = try makeActor()
        try await seed([
            sealedRow("srv_4"),
            row("srv_5", isEncrypted: false, mode: nil, content: "bonjour"),
            row("srv_6", isEncrypted: true, mode: "server", content: "lisible par le serveur")
        ], in: queue)

        try await ServedSignalStore(persistence: actor).hideForMe(ids: ["srv_4", "srv_5", "srv_6"])

        let held = try await queue.read { db in
            try String.fetchAll(db, sql: "SELECT localId FROM messages ORDER BY localId")
        }
        XCTAssertEqual(held, ["srv_4"])
    }

    func test_hideForMe_ligneScelleeDejaMasquee_gardeSaDate() async throws {
        let (actor, queue) = try makeActor()
        let earlier = Date(timeIntervalSince1970: 1_800_000_000)
        try await seed([sealedRow("srv_7")], in: queue)
        try await actor.markDeleted(localId: "srv_7", deletedAt: earlier, origin: .announced)

        try await ServedSignalStore(persistence: actor).hideForMe(ids: ["srv_7"], at: earlier.addingTimeInterval(3_600))

        let kept = try await fetch("srv_7", in: queue)
        XCTAssertEqual(kept?.deletedAt?.timeIntervalSince1970 ?? 0, earlier.timeIntervalSince1970, accuracy: 1)
    }
}
