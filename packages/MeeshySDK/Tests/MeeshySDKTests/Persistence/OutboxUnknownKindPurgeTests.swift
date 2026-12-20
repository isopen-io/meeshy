import XCTest
import GRDB
@testable import MeeshySDK

/// **Une ligne dont ce build ne connaît pas le `kind` ne doit jamais atteindre
/// le décodeur** (#24931, #24932).
///
/// `OutboxKind` est un `String` brut persisté dans la colonne `outbox.kind`, et
/// `OutboxRecord` se décode par `Codable`. Retirer un cas rend donc INDÉCODABLE
/// toute ligne gravée par une version antérieure qui le portait — et le coût
/// n'est pas la perte de CETTE ligne, c'est la perte de toutes les autres :
///
/// - `OutboxFlusher.drainDueRows` lit son lot par un `fetchAll`. Un seul `kind`
///   inconnu le fait lever ; le `catch` rend un lot VIDE, la boucle sort, et
///   aucun réveil n'est réarmé. Tout ce qui attendait — messages non envoyés,
///   réactions, posts, commentaires — reste en file pour toujours.
/// - `bootRecovery`, le seul site qui pourrait réparer la file, lit lui aussi
///   par `fetchAll` AVANT d'écrire : il lève à son tour, et la purge de fin de
///   file qu'il porte ne tourne jamais.
///
/// > **Un échec attrapé et journalisé a la forme d'une panne GÉRÉE.** Les deux
/// > `catch` ci-dessus sont justes — ils empêchent un plantage — et c'est
/// > précisément ce qui rend le défaut invisible : la file ne tombe pas, elle
/// > se tait. Une ligne de journal est le seul témoin, et personne ne la lit.
///
/// D'où la forme de la purge : **en SQL BRUT** (rien à décoder), **avant toute
/// lecture décodée** de `bootRecovery`, et **dérivée de `OutboxKind.allCases`**
/// — jamais d'une liste des genres retirés ce jour-là. Une liste choisie à la
/// main n'atteint pas ce qu'elle ne nomme pas, et le prochain retrait n'aurait
/// rien à se rappeler.
final class OutboxUnknownKindPurgeTests: XCTestCase {

    private var queue: OfflineQueue { OfflineQueue.shared }
    private var pool: (any DatabaseWriter)!

    override func setUp() async throws {
        let queuePool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: queuePool)
        await OfflineQueue.shared.configure(pool: queuePool)
        await queue.clearAll()
        pool = await queue.outboxPoolForTesting
    }

    override func tearDown() async throws {
        await queue.clearAll()
        pool = nil
    }

    // MARK: - Graver une ligne que ce build ne sait pas lire

    /// Écrit une ligne d'outbox en SQL, sans passer par `OutboxRecord` — c'est
    /// la seule façon de produire un `kind` que l'énumération ne porte pas,
    /// donc la seule façon de reproduire ce qu'une version antérieure a gravé.
    private func engraveRow(kind: String, id: String) async throws {
        try await pool.write { db in
            try db.execute(sql: """
                INSERT INTO outbox
                    (id, kind, conversationId, messageLocalId, clientMessageId,
                     payload, status, attempts, lastError,
                     createdAt, updatedAt, nextAttemptAt)
                VALUES (?, ?, ?, NULL, ?, ?, ?, 0, NULL, ?, ?, ?)
                """, arguments: [
                    id, kind, "conv-1", "cid_\(id)",
                    Data("{}".utf8), OutboxStatus.pending.rawValue,
                    Date(), Date(), Date()
                ])
        }
    }

    private func remainingIds() async throws -> Set<String> {
        try await pool.read { db in
            Set(try String.fetchAll(db, sql: "SELECT id FROM outbox"))
        }
    }

    // MARK: - La prémisse : sans purge, UNE ligne tue toute lecture

    /// Le témoin du MÉCANISME, pas du correctif. Sans lui, rien ne dit
    /// pourquoi la purge doit être en SQL brut : on croirait qu'une ligne
    /// indécodable est simplement ignorée par GRDB.
    func test_fetchAll_throwsAsSoonAsOneRowCarriesAnUnknownKind() async throws {
        try await engraveRow(kind: "createConversation", id: "ob_retired")

        do {
            _ = try await pool.read { db in try OutboxRecord.fetchAll(db) }
            XCTFail("un `kind` inconnu doit faire LEVER le fetchAll — c'est la panne que la purge évite")
        } catch {
            // Attendu : c'est exactement ce que `OutboxFlusher` attrape et
            // journalise, en rendant un lot vide.
        }
    }

    // MARK: - Les deux genres retirés

    func test_theTwoRetiredKinds_areNoLongerDeclared() {
        XCTAssertNil(OutboxKind(rawValue: "createConversation"),
                     "#24931 — le genre est retiré, aucun site de production ne l'enfilait")
        XCTAssertNil(OutboxKind(rawValue: "repostStory"),
                     "#24932 — le genre est retiré, aucune cible ne produisait sa charge")
    }

    func test_bootRecovery_discardsARowWhoseKindWasRetired() async throws {
        try await engraveRow(kind: "createConversation", id: "ob_cc")
        try await engraveRow(kind: "repostStory", id: "ob_rs")

        let report = try await queue.bootRecovery()

        let remaining = try await remainingIds()
        XCTAssertEqual(report.unknownKindDiscarded, 2)
        XCTAssertTrue(remaining.isEmpty)
    }

    // MARK: - L'ensemble se DÉRIVE, il ne se récite pas

    /// Un genre qu'aucune version n'a jamais livré est jeté comme les deux
    /// retirés : la purge ne lit pas une liste de retraits, elle lit ce que ce
    /// build SAIT lire. C'est ce qui la rend valable pour le retrait suivant,
    /// sans migration neuve ni rappel à tenir.
    func test_bootRecovery_discardsAKindNoVersionEverShipped() async throws {
        try await engraveRow(kind: "someKindFromAnotherTimeline", id: "ob_future")

        let report = try await queue.bootRecovery()

        let remaining = try await remainingIds()
        XCTAssertEqual(report.unknownKindDiscarded, 1)
        XCTAssertTrue(remaining.isEmpty)
    }

    // MARK: - Ce que la purge PROTÈGE

    /// Le vrai dommage n'est pas la ligne perdue : c'est la file gelée. Après
    /// la purge, la ligne saine se relit, et elle est toujours en attente.
    func test_bootRecovery_withAPoisonedRow_leavesTheHealthyRowsDrainable() async throws {
        try await queue.enqueue(
            OfflineQueueItem(conversationId: "conv-1", content: "pas encore parti",
                             clientMessageId: "cid_healthy_\(UUID().uuidString.lowercased())")
        )
        try await engraveRow(kind: "createConversation", id: "ob_poison")

        _ = try await queue.bootRecovery()

        let rows = try await pool.read { db in try OutboxRecord.fetchAll(db) }
        XCTAssertEqual(rows.count, 1, "la ligne saine survit, la ligne empoisonnée est partie")
        XCTAssertEqual(rows.first?.kind, .sendMessage)
        XCTAssertEqual(rows.first?.status, .pending, "et elle est toujours à envoyer")
    }

    /// La purge ne touche RIEN quand tout est lisible — une file saine ne paie
    /// pas un `DELETE` à chaque démarrage.
    func test_bootRecovery_onAHealthyQueue_discardsNothing() async throws {
        try await queue.enqueue(
            OfflineQueueItem(conversationId: "conv-1", content: "bonjour",
                             clientMessageId: "cid_ok_\(UUID().uuidString.lowercased())")
        )

        let report = try await queue.bootRecovery()

        let remaining = try await remainingIds()
        XCTAssertEqual(report.unknownKindDiscarded, 0)
        XCTAssertEqual(remaining.count, 1)
    }
}
