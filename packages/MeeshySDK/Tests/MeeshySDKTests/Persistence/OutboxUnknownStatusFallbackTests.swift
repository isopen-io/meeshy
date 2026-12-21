import XCTest
import GRDB
@testable import MeeshySDK

/// **Une ligne d'outbox dont ce build ne connaît pas le `status` ne doit pas
/// emporter ses voisines** (#25058, troisième colonne de la famille ouverte par
/// #24931 et #25049).
///
/// `outbox.status` porte le `rawValue` d'`OutboxStatus`, et `OutboxRecord` se
/// décode par `Codable`. Une valeur que l'énumération ne porte pas — un cas
/// retiré, ou un cas qu'une version PLUS RÉCENTE a gravé avant un retour en
/// arrière — rendait la ligne indécodable, et avec elle **tout lot qui la
/// traverse** :
///
/// - `UnsentPublication.fetchAll` lit les lignes `.createPost` **sans filtre de
///   statut** (`kind == createPost`, `cancelRequestedAt == nil`), donc il décode
///   le statut de CHACUNE. Une seule valeur inconnue fait lever le `fetchAll`,
///   `unsentPublications()` attrape, journalise et rend `[]` — et l'écran
///   « Publications non envoyées » devient **vide alors que les brouillons sont
///   là**. L'auteur ne voit plus ce qu'il n'a pas publié.
/// - Les `OutboxRecord.fetchOne(db, key:)` des chemins de reprise (relance,
///   annulation, progression de média) décodent par clé primaire, sans filtre
///   non plus : chacun lève sur cette ligne.
///
/// > Le fichier qui porte le défaut montrait déjà le bon réflexe une couche plus
/// > bas : `RecoveredOfflinePost(record:)` décode la charge en `try?` et rend
/// > `nil`, donc une charge illisible ne coûte QUE sa ligne. Le statut, lui, se
/// > décodait un cran plus haut — dans le `fetchAll` — où la tolérance par ligne
/// > n'existe pas.
///
/// ## Pourquoi un repli, et pourquoi `.failed`
///
/// Le remède juste dépend de ce que vaut la ligne sans son enum (ADR #25049).
/// Une ligne `.createPost` porte **le post que l'utilisateur n'a pas publié** —
/// son texte, ses médias locaux : la purge de #24931 y coûterait ce contenu.
/// Donc elle se REPLIE.
///
/// Et le repli neutre n'est pas le même que celui de `messages.state`, pour une
/// raison de FOND : `MessageState` ne DÉCORE qu'une bulle, tandis
/// qu'`OutboxStatus` **gouverne un envoi**.
///
/// - `.pending` rendrait la ligne éligible au drain : un statut ajouté par une
///   version plus récente (une attente, une annulation en cours) se mettrait à
///   **partir tout seul** — publier au nom de l'auteur ce qu'il n'a pas demandé.
/// - `.inflight` dirait « en cours » pour un envoi que personne ne porte.
/// - `.exhausted` rangerait la ligne parmi les mortes, que la rétention finit
///   par balayer — la purge, par un autre chemin.
///
/// `.failed` est le seul état qui ne prend AUCUNE initiative : la ligne reste,
/// l'auteur la voit, et « Réessayer » la rend à la file sur SON geste. C'est
/// exactement le choix déjà fait pour une ligne `.inflight` orpheline (#13824).
final class OutboxUnknownStatusFallbackTests: XCTestCase {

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

    /// Grave une ligne en SQL, sans passer par `OutboxRecord` — la seule façon
    /// de produire un `status` que l'énumération ne porte pas, donc la seule
    /// façon de reproduire ce qu'un autre build a gravé.
    private func engraveRow(
        status: String,
        id: String,
        kind: OutboxKind = .createPost,
        payload: Data
    ) async throws {
        try await pool.write { db in
            try db.execute(sql: """
                INSERT INTO outbox
                    (id, kind, conversationId, messageLocalId, clientMessageId,
                     payload, status, attempts, lastError,
                     createdAt, updatedAt, nextAttemptAt)
                VALUES (?, ?, ?, NULL, ?, ?, ?, 0, NULL, ?, ?, ?)
                """, arguments: [
                    id, kind.rawValue, "conv-1", "cid_\(id)",
                    payload, status,
                    Date(), Date(), Date()
                ])
        }
    }

    private func createPostPayload(cmid: String, content: String) throws -> Data {
        try JSONEncoder().encode(
            CreatePostPayload(
                clientMutationId: cmid,
                content: content,
                attachmentIds: [],
                visibility: "PUBLIC",
                type: "POST"
            )
        )
    }

    private func enqueueHealthyPost(cmid: String, content: String) async throws {
        try await queue.enqueue(
            .createPost,
            payload: CreatePostPayload(
                clientMutationId: cmid,
                content: content,
                attachmentIds: [],
                visibility: "PUBLIC",
                type: "POST"
            ),
            conversationId: nil
        )
    }

    // MARK: - La propriété

    /// Le cœur du lot : la lecture ne lève plus.
    func test_fetchAll_doesNotThrowWhenARowCarriesAnUnknownStatus() async throws {
        try await engraveRow(
            status: "awaitingSomethingThisBuildNeverShipped",
            id: "ob_future_status",
            payload: try createPostPayload(cmid: "cmid_future", content: "un brouillon")
        )

        let rows = try await pool.read { db in try OutboxRecord.fetchAll(db) }

        XCTAssertEqual(rows.count, 1)
        XCTAssertEqual(rows.first?.status, .failed,
                       "un statut inconnu se lit en échec — l'état qui ne prend aucune initiative")
    }

    /// Les DEUX chemins de décodage sont fermés : un record GRDB `Codable` se
    /// décode par `DatabaseValueConvertible` **ou** par `Decodable` selon la
    /// colonne et la version de GRDB. N'en fermer qu'un ferait tenir la
    /// propriété par la cuisine interne d'une dépendance, que rien ici ne garde.
    func test_bothDecodingPaths_fallBackToFailed() throws {
        XCTAssertEqual(
            OutboxStatus.fromDatabaseValue("awaitingSomethingThisBuildNeverShipped".databaseValue),
            .failed,
            "chemin DatabaseValueConvertible"
        )

        // Décodé dans un conteneur à clés — la forme même sous laquelle GRDB
        // présente la colonne quand il emprunte le chemin `Decodable`, et non un
        // fragment de premier niveau que rien en production ne produit.
        struct Row: Decodable { let status: OutboxStatus }
        let decoded = try JSONDecoder().decode(
            Row.self,
            from: Data(#"{"status":"awaitingSomethingThisBuildNeverShipped"}"#.utf8)
        )
        XCTAssertEqual(decoded.status, .failed, "chemin Decodable")
    }

    /// Un statut CONNU n'est pas touché — le repli ne s'applique qu'à l'inconnu.
    func test_knownStatuses_areUnaffected() {
        for status in [OutboxStatus.pending, .inflight, .failed, .exhausted] {
            XCTAssertEqual(
                OutboxStatus.fromDatabaseValue(status.rawValue.databaseValue),
                status
            )
        }
    }

    // MARK: - Ce que le repli PROTÈGE

    /// Le vrai dommage n'était pas la ligne illisible : c'était la liste vidée.
    /// Sans le repli, `unsentPublications()` rendait `[]` — les deux brouillons
    /// disparus de l'écran, alors que les deux étaient sur l'appareil.
    func test_unsentPublications_keepsTheHealthyDraftsAlongsideTheUnreadableRow() async throws {
        try await enqueueHealthyPost(cmid: "cmid_healthy", content: "celui-ci est lisible")
        try await engraveRow(
            status: "awaitingSomethingThisBuildNeverShipped",
            id: "ob_future_status",
            payload: try createPostPayload(cmid: "cmid_future", content: "celui-ci porte un statut inconnu")
        )

        let publications = await queue.unsentPublications()

        XCTAssertEqual(publications.count, 2,
                       "les deux brouillons sont rendus — aucun ne part avec l'autre")
        let byId = Dictionary(uniqueKeysWithValues: publications.map { ($0.id, $0) })
        XCTAssertEqual(byId["cmid_healthy"]?.state, .waiting)
        XCTAssertEqual(byId["cmid_future"]?.state, .failed,
                       "la ligne au statut inconnu se montre en échec, donc « Réessayer » est offert")
        XCTAssertEqual(byId["cmid_future"]?.draft.content, "celui-ci porte un statut inconnu",
                       "et son CONTENU est intact — c'est ce que la purge aurait coûté")
    }

    /// Un repli de LECTURE ne réécrit rien : la valeur inconnue reste sur le
    /// disque, donc réinstaller le build qui la connaît la retrouve intacte.
    func test_theFallbackDoesNotRewriteTheRow() async throws {
        try await engraveRow(
            status: "awaitingSomethingThisBuildNeverShipped",
            id: "ob_future_status",
            payload: try createPostPayload(cmid: "cmid_future", content: "un brouillon")
        )

        _ = try await pool.read { db in try OutboxRecord.fetchAll(db) }

        let raw = try await pool.read { db in
            try String.fetchOne(db, sql: "SELECT status FROM outbox WHERE id = ?",
                                arguments: ["ob_future_status"])
        }
        XCTAssertEqual(raw, "awaitingSomethingThisBuildNeverShipped",
                       "la colonne est inchangée — un repli de lecture n'est pas une migration")
    }

    /// **Et la ligne ne part JAMAIS d'elle-même.** C'est ce qui disqualifiait
    /// `.pending` comme repli : le drain élit ses lignes par un filtre SQL sur
    /// la colonne BRUTE, que le repli ne touche pas. Une valeur inconnue n'y
    /// répond donc pas, et rien ne publie au nom de l'auteur ce qu'il n'a pas
    /// demandé — il garde la décision.
    func test_aRowWithAnUnknownStatus_isNeverPickedUpByTheDrainOnItsOwn() async throws {
        try await engraveRow(
            status: "awaitingSomethingThisBuildNeverShipped",
            id: "ob_future_status",
            payload: try createPostPayload(cmid: "cmid_future", content: "un brouillon")
        )

        let due = try await pool.read { db in
            try OutboxRecord
                .filter(Column("status") == OutboxStatus.pending.rawValue)
                .fetchAll(db)
        }

        XCTAssertTrue(due.isEmpty,
                      "le repli rend la ligne LISIBLE, il ne la rend pas ENVOYABLE")
    }

    // MARK: - Les deux remèdes sont distincts, et c'est délibéré

    /// `outbox.kind` et `outbox.status` sont deux colonnes de la MÊME table, et
    /// elles ne reçoivent pas le même remède : un genre inconnu ne peut être
    /// dépêché par aucune branche (la ligne ne vaut rien ⇒ purge, #24931), un
    /// statut inconnu laisse la ligne parfaitement dépêchable (⇒ repli). Ce
    /// témoin fige le contraste, pour qu'un lot futur ne l'uniformise pas par
    /// symétrie apparente.
    func test_anUnknownKindStillThrows_becauseItsRemedyIsThePurge() async throws {
        try await engraveRow(
            status: OutboxStatus.pending.rawValue,
            id: "ob_retired_kind",
            kind: .createPost,
            payload: try createPostPayload(cmid: "cmid_kind", content: "peu importe")
        )
        try await pool.write { db in
            try db.execute(sql: "UPDATE outbox SET kind = ? WHERE id = ?",
                           arguments: ["createConversation", "ob_retired_kind"])
        }

        do {
            _ = try await pool.read { db in try OutboxRecord.fetchAll(db) }
            XCTFail("un `kind` inconnu doit toujours lever — c'est la purge qui le traite, pas un repli")
        } catch {
            // Attendu : `OutboxUnknownKindPurge` le jette avant toute lecture
            // décodée, en SQL brut.
        }
    }
}
