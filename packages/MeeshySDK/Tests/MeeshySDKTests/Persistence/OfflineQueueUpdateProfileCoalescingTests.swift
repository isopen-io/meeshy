import XCTest
import GRDB
@testable import MeeshySDK

/// **Deux enregistrements de profil faits hors ligne ne partent pas deux fois,
/// et le second n'écrase pas le premier** (#24933).
///
/// La file des réglages tenait ce contrat avec un plafond de 50, une fusion
/// maison et aucun lien avec la pastille de synchro. Réunie dans l'outbox, la
/// même promesse passe par la coalescence par ancre — mais un remplacement
/// « dernier gagnant » SEUL perdrait un champ : un enregistrement OMET les
/// champs intacts, donc la ligne survivante doit porter le PLI des deux corps.
final class OfflineQueueUpdateProfileCoalescingTests: XCTestCase {

    private var queue: OfflineQueue { OfflineQueue.shared }
    private var pool: DatabaseQueue!

    override func setUp() async throws {
        try await super.setUp()
        pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
        await queue.configure(pool: pool)
        await queue.clearAll()
        try await pool.write { db in try db.execute(sql: "DELETE FROM outbox") }
    }

    override func tearDown() async throws {
        await queue.clearAll()
        try? await pool.write { db in try db.execute(sql: "DELETE FROM outbox") }
        pool = nil
        try await super.tearDown()
    }

    @discardableResult
    private func enqueueProfile(_ body: String, avatarUrl: String? = nil) async throws -> String {
        let cmid = ClientMutationId.generate()
        try await queue.enqueue(
            .updateProfile,
            payload: UpdateProfilePayload(
                clientMutationId: cmid,
                fields: Data(body.utf8),
                avatarUrl: avatarUrl
            )
        )
        return cmid
    }

    private func storedRows() async throws -> [OutboxRecord] {
        try await pool.read { db in
            try OutboxRecord
                .filter(Column("kind") == OutboxKind.updateProfile.rawValue)
                .order(Column("createdAt"))
                .fetchAll(db)
        }
    }

    private func storedFields() async throws -> [String: Any] {
        let rows = try await storedRows()
        XCTAssertEqual(rows.count, 1, "la coalescence doit laisser UNE seule édition de profil en file")
        let payload = try JSONDecoder().decode(UpdateProfilePayload.self, from: rows[0].payload)
        let fields = try XCTUnwrap(payload.fields)
        return try XCTUnwrap(try JSONSerialization.jsonObject(with: fields) as? [String: Any])
    }

    func test_twoOfflineSaves_collapseToOneRow() async throws {
        try await enqueueProfile(#"{"displayName":"Camille"}"#)
        let newest = try await enqueueProfile(#"{"displayName":"Camille R."}"#)

        let rows = try await storedRows()
        XCTAssertEqual(rows.count, 1)
        XCTAssertEqual(rows[0].clientMessageId, newest, "la ligne survivante est celle du dernier enregistrement")
    }

    /// LE TÉMOIN QUI COMPTE — et il ne peut pas tomber sous un simple
    /// « dernier gagnant », parce que `bio` n'est mentionné que par le PREMIER.
    func test_twoOfflineSaves_keepAFieldOnlyTheFirstOneTouched() async throws {
        try await enqueueProfile(#"{"bio":"","displayName":"Camille"}"#)
        try await enqueueProfile(#"{"displayName":"Camille R."}"#)

        let fields = try await storedFields()

        XCTAssertEqual(fields["displayName"] as? String, "Camille R.", "la dernière intention gagne, champ par champ")
        XCTAssertEqual(fields["bio"] as? String, "", "une bio effacée au premier enregistrement ne se perd pas au second")
    }

    /// Un enregistrement qui ne touche pas l'avatar ne l'efface pas : les deux
    /// moitiés de la charge se plient, pas seulement les champs.
    func test_aLaterSaveWithoutAvatar_keepsThePendingAvatar() async throws {
        try await enqueueProfile(#"{"displayName":"Camille"}"#, avatarUrl: "https://cdn/a.png")
        try await enqueueProfile(#"{"bio":"Salut"}"#)

        let rows = try await storedRows()
        XCTAssertEqual(rows.count, 1)
        let payload = try JSONDecoder().decode(UpdateProfilePayload.self, from: rows[0].payload)
        XCTAssertEqual(payload.avatarUrl, "https://cdn/a.png")
    }

    /// Une édition en attente COMPTE pour la pastille de synchro : c'est la
    /// surface que la file des réglages n'avait pas, et la raison première de
    /// la réunion.
    func test_updateProfile_countsTowardTheSyncIndicator() {
        XCTAssertTrue(OutboxKind.updateProfile.countsTowardSyncIndicator)
        XCTAssertTrue(OutboxKind.userSettingsRawValues.contains(OutboxKind.updateProfile.rawValue))
        XCTAssertTrue(OutboxKind.userSettingsRawValues.contains(OutboxKind.updateSettings.rawValue))
        XCTAssertFalse(
            OutboxKind.userSettingsRawValues.contains(OutboxKind.sendMessage.rawValue),
            "un message non envoyé n'est pas une « modification en attente »"
        )
    }
}
