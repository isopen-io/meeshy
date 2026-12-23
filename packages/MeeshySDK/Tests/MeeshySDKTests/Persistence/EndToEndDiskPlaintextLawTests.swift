import XCTest
import GRDB
@testable import MeeshySDK

/// Le clair d'un message chiffré de bout en bout ne s'écrit sur le disque que
/// dans le coffre libsignal (#12999) : ni la base des messages, ni le cache du
/// fil, ni celui des conversations. Modèle : appareil volé.
final class EndToEndDiskPlaintextLawTests: XCTestCase {
    private let secret = "le secret que seul le coffre garde"

    private func makeActor() throws -> (MessagePersistenceActor, DatabaseQueue) {
        let queue = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: queue)
        return (MessagePersistenceActor(dbWriter: queue, currentUserId: "u-me"), queue)
    }

    private func storedContents(in queue: DatabaseQueue) throws -> [String] {
        try queue.read { db in try String.fetchAll(db, sql: "SELECT content FROM messages WHERE content IS NOT NULL") }
    }

    func test_anEndToEndRow_isWrittenWithTheLiteral_whateverItsWriterHolds() throws {
        let (_, queue) = try makeActor()
        var row = MessageRecordFactory.make(localId: "cid_1", content: secret)
        row.isEncrypted = true
        row.encryptionMode = E2EEWire.mode

        try queue.write { db in try row.insert(db) }
        row.content = secret + " modifié"
        try queue.write { db in try row.update(db) }

        XCTAssertEqual(try storedContents(in: queue), [E2EEWire.contentPlaceholder])
    }

    func test_aClearRow_andAServerEncryptedRow_keepTheirText() throws {
        let (_, queue) = try makeActor()
        var server = MessageRecordFactory.make(localId: "srv_2", content: "lisible par le serveur")
        server.isEncrypted = true
        server.encryptionMode = "server"

        try queue.write { db in
            try MessageRecordFactory.make(localId: "srv_1", content: "en clair").insert(db)
            try server.insert(db)
        }

        XCTAssertEqual(Set(try storedContents(in: queue)), ["en clair", "lisible par le serveur"])
    }

    func test_aMessageReadOnTheDevice_isCachedWithTheLiteral_andWithoutItsProvenance() throws {
        var message = MeeshyMessage(id: "srv_3", conversationId: "c1", content: E2EEWire.contentPlaceholder)
        message.isEncrypted = true
        message.encryptionMode = E2EEWire.mode
        message.adoptDecryptedContent(secret)
        XCTAssertTrue(message.isContentDecryptedOnDevice)

        let json = String(decoding: try JSONEncoder().encode(message), as: UTF8.self)
        let cached = try JSONDecoder().decode(MeeshyMessage.self, from: Data(json.utf8))

        XCTAssertFalse(json.contains(secret))
        XCTAssertEqual(cached.content, E2EEWire.contentPlaceholder)
        XCTAssertTrue(cached.isEncrypted)
        XCTAssertFalse(cached.isContentDecryptedOnDevice)
    }

    func test_aSealedFacet_carriesNoTextNorTranslation_andASealedNature() {
        let facet = LastMessageFacet.sent(id: "cid_4", text: secret, at: Date(), originalLanguage: "fr")

        let sealed = facet.sealedForEndToEnd(true)

        XCTAssertNil(sealed.preview)
        XCTAssertNil(sealed.translations)
        XCTAssertEqual(sealed.nature?.isEncrypted, true)
        XCTAssertEqual(sealed.id, "cid_4")
        XCTAssertEqual(sealed.senderName, facet.senderName)
        XCTAssertEqual(facet.sealedForEndToEnd(false).preview, facet.preview)
    }

    func test_resealing_rewritesTheLegacyRows_theirQuotes_andTheSearchIndex() async throws {
        let (actor, queue) = try makeActor()
        let quote = ReplyReference(messageId: "srv_5", authorName: "Moi", previewText: secret)
        var reply = MessageRecordFactory.make(localId: "srv_6", content: "réponse en clair")
        reply.replyToId = "srv_5"
        reply.replyToJson = try JSONEncoder().encode(quote)
        var legacy = MessageRecordFactory.make(localId: "cid_5", content: secret)
        legacy.serverId = "srv_5"
        let rows = [legacy, reply]
        try await queue.write { db in
            try rows.forEach { try $0.insert(db) }
            try MessageRecordFactory.make(localId: "srv_7", content: "autre conversation").insert(db)
        }

        let sealed = try await actor.endToEndRowSealer.seal(messageKeys: ["srv_5"])

        XCTAssertEqual(sealed.rows, 1)
        XCTAssertEqual(sealed.conversationIds, ["conv_default"])
        XCTAssertEqual(Set(try storedContents(in: queue)), [E2EEWire.contentPlaceholder, "réponse en clair", "autre conversation"])
        let quotes = try await queue.read { db in try Data.fetchAll(db, sql: "SELECT replyToJson FROM messages WHERE replyToJson IS NOT NULL") }
        XCTAssertFalse(quotes.contains { String(decoding: $0, as: UTF8.self).contains(secret) })
        let hits = try await queue.read { db in
            try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM messages_fts WHERE messages_fts MATCH 'coffre'")
        }
        XCTAssertEqual(hits, 0, "l'index plein texte ne retrouve plus le clair")
        let row = try await queue.read { db in try MessageRecord.fetchOne(db, key: "cid_5") }
        XCTAssertEqual(row?.isEncrypted, true)
        XCTAssertEqual(row?.encryptionMode, E2EEWire.mode)
    }

    /// Audit #12999 (B-1) — l'écho de mon envoi réécrivait le clair par du SQL
    /// brut, hors de l'encodage de `MessageRecord`. L'affectation scellée l'en
    /// empêche, et l'index plein texte n'indexe jamais le texte d'une telle
    /// ligne, même écrit par un SQL qui oublierait la règle.
    func test_aRawSQLWriteOfAnEndToEndRow_isSealed_andNeverIndexed() async throws {
        let (actor, queue) = try makeActor()
        var row = MessageRecordFactory.make(localId: "cid_9", content: E2EEWire.contentPlaceholder)
        row.isEncrypted = true
        row.encryptionMode = E2EEWire.mode
        let inserted = row
        try await queue.write { db in try inserted.insert(db) }

        try await actor.updateServerAckedFields(
            localId: "cid_9", content: secret, attachmentsJson: nil, reactionsJson: nil, pinnedAt: nil, pinnedBy: nil,
            isEdited: false, editedAt: nil, deletedAt: nil, deliveredCount: 0, readCount: 0,
            deliveredToAllAt: nil, readByAllAt: nil, updatedAt: Date()
        )
        XCTAssertEqual(try storedContents(in: queue), [E2EEWire.contentPlaceholder])

        let secret = secret
        try await queue.write { db in
            try db.execute(sql: "UPDATE messages SET content = ? WHERE localId = 'cid_9'", arguments: [secret])
        }
        let hits = try await queue.read { db in
            try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM messages_fts WHERE messages_fts MATCH 'coffre'")
        }
        XCTAssertEqual(hits, 0)
    }

    /// Tout `UPDATE` brut qui écrit `content` passe par l'affectation scellée.
    func test_everyRawContentWrite_usesTheSealedAssignment() throws {
        let persistence = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshySDK/Persistence")
        let files = try XCTUnwrap(FileManager.default.enumerator(at: persistence, includingPropertiesForKeys: nil))
            .compactMap { $0 as? URL }.filter { $0.pathExtension == "swift" }
        XCTAssertFalse(files.isEmpty)
        let offenders = try files.filter { url in
            let source = try String(contentsOf: url, encoding: .utf8)
            return source.range(of: #"(SET|,)\s+content\s*=\s*\?"#, options: .regularExpression) != nil
        }.map(\.lastPathComponent)
        XCTAssertEqual(offenders, [], "écrire `\\(EndToEndContentSeal.sealedContentAssignment)`")
        let misplaced = try files.filter { url in
            let source = try String(contentsOf: url, encoding: .utf8)
            let uses = source.components(separatedBy: "EndToEndContentSeal.sealedContentAssignment").count - 1
            let leading = source.components(separatedBy: .newlines).filter {
                $0.range(of: #"SET\s+\\\(EndToEndContentSeal\.sealedContentAssignment\)"#, options: .regularExpression) != nil
            }.count
            return url.lastPathComponent != "MessageMigrations+PlaintextErasures.swift" && uses != leading
        }.map(\.lastPathComponent)
        XCTAssertEqual(misplaced, [], "l'affectation scellée vient en tête du SET : `?1` y est le texte")
    }

    /// Audit tour 3 (A, B) — une base de `dev`, ou d'une version provisoire, qui
    /// tient le clair d'une ligne marquée : la migration la rescelle, retire les
    /// déclencheurs provisoires et reconstruit l'index depuis l'expression scellée.
    func test_upgradingADevDatabase_sealsTheRow_dropsProvisionalTriggers_andLeavesAConsistentIndex() throws {
        let queue = try DatabaseQueue()
        try MessageDatabaseMigrations.migrate(queue, upTo: "messages_e2ee_plaintext_erasures")
        var legacy = MessageRecordFactory.make(localId: "srv_30", content: secret)
        legacy.isEncrypted = true
        legacy.encryptionMode = E2EEWire.mode
        let rows = [legacy], secret = secret
        try queue.write { db in
            try rows.forEach { try $0.insertAsOfStoredSchema(db) }
            try db.execute(sql: "UPDATE messages SET content = ? WHERE localId = 'srv_30'", arguments: [secret])
            try db.execute(sql: "CREATE TRIGGER e2ee_content_sealed_on_update AFTER UPDATE ON messages BEGIN SELECT 1; END")
        }

        try MessageDatabaseMigrations.runAll(on: queue)

        XCTAssertEqual(try storedContents(in: queue), [E2EEWire.contentPlaceholder])
        try queue.write { db in
            try db.execute(sql: "INSERT INTO messages_fts(messages_fts, rank) VALUES('integrity-check', 1)")
            XCTAssertEqual(try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM messages_fts WHERE messages_fts MATCH 'coffre'"), 0)
            XCTAssertEqual(try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM sqlite_master WHERE name = 'e2ee_content_sealed_on_update'"), 0)
        }
    }

    /// Audit tour 3 (C) — le rescelleur nomme toute conversation chiffrée,
    /// même déjà rescellée par la migration : son cache du fil se vide.
    func test_theResealer_namesConversationsWhoseRowsTheMigrationAlreadySealed() async throws {
        let (actor, queue) = try makeActor()
        var row = MessageRecordFactory.make(localId: "srv_31", conversationId: "conv_sealed", content: E2EEWire.contentPlaceholder)
        row.isEncrypted = true
        row.encryptionMode = E2EEWire.mode
        let inserted = row
        try await queue.write { db in try inserted.insert(db) }

        let outcome = try await actor.endToEndRowSealer.seal(messageKeys: [])

        XCTAssertEqual(outcome.conversationIds, ["conv_sealed"])
    }

    /// Audit tour 4 — la migration rend à la connexion son mode d'effacement
    /// (la SQLite d'Apple démarre en mode rapide) au lieu de le couper.
    func test_theMigration_restoresTheConnectionsSecureDeleteMode() throws {
        let queue = try DatabaseQueue()
        let before = try queue.read { db in try Int.fetchOne(db, sql: "PRAGMA secure_delete") }

        try MessageDatabaseMigrations.runAll(on: queue)

        let after = try queue.read { db in try Int.fetchOne(db, sql: "PRAGMA secure_delete") }
        XCTAssertEqual(after, before)
    }

    // MARK: - Le sticker scellé est un clair (#23431)

    private static let stickerSecret = "Dakar en secret"

    private func sealedSticker() throws -> MessageSticker {
        let ref = try XCTUnwrap(PackStickerRef(pack: "mee", rev: 3, key: "instant-soleil", alt: "☀️",
                                               slots: ["ville": Self.stickerSecret]))
        return .byReference(.pack(ref))
    }

    private func storedStickerColumns(in queue: DatabaseQueue) throws -> [Row] {
        try queue.read { db in try Row.fetchAll(db, sql: "SELECT messageType, stickerJson FROM messages ORDER BY localId") }
    }

    func test_anEndToEndRow_isWrittenWithoutItsSticker_norTheStickerType() throws {
        let (_, queue) = try makeActor()
        var row = MessageRecordFactory.make(localId: "cid_s1", content: secret)
        row.isEncrypted = true
        row.encryptionMode = E2EEWire.mode
        row.messageType = MeeshyMessage.MessageType.sticker.rawValue
        row.stickerJson = String(decoding: try JSONEncoder().encode(try sealedSticker()), as: UTF8.self)

        try queue.write { db in try row.insert(db) }

        let stored = try XCTUnwrap(try storedStickerColumns(in: queue).first)
        XCTAssertNil(stored["stickerJson"] as String?, "la référence scellée ne vit qu'au coffre")
        XCTAssertEqual(stored["messageType"] as String?, "text", "le type gardé est celui que la passerelle sert")
    }

    func test_aClearStickerRow_keepsItsReference() throws {
        let (_, queue) = try makeActor()
        var row = MessageRecordFactory.make(localId: "srv_s2", content: "")
        row.messageType = MeeshyMessage.MessageType.sticker.rawValue
        row.stickerJson = String(decoding: try JSONEncoder().encode(try sealedSticker()), as: UTF8.self)

        try queue.write { db in try row.insert(db) }

        let stored = try XCTUnwrap(try storedStickerColumns(in: queue).first)
        XCTAssertNotNil(stored["stickerJson"] as String?)
        XCTAssertEqual(stored["messageType"] as String?, "sticker")
    }

    func test_aProvenStickerPosedInMemory_isCachedWithoutItsReference() throws {
        var message = MeeshyMessage(id: "srv_s3", conversationId: "c1", content: E2EEWire.contentPlaceholder,
                                    messageType: .sticker)
        message.isEncrypted = true
        message.encryptionMode = E2EEWire.mode
        message.adoptDecryptedContent("☀️ 31° \(Self.stickerSecret)")
        message.sticker = try sealedSticker()

        let json = String(decoding: try JSONEncoder().encode(message), as: UTF8.self)
        let cached = try JSONDecoder().decode(MeeshyMessage.self, from: Data(json.utf8))

        XCTAssertFalse(json.contains(Self.stickerSecret))
        XCTAssertFalse(json.contains("instant-soleil"))
        XCTAssertNil(cached.sticker)
        XCTAssertEqual(cached.messageType, .text)
    }

    func test_aClearStickerMessage_isCachedWithItsReference() throws {
        var message = MeeshyMessage(id: "srv_s4", conversationId: "c1", content: "", messageType: .sticker)
        message.sticker = try sealedSticker()

        let cached = try JSONDecoder().decode(MeeshyMessage.self, from: JSONEncoder().encode(message))

        XCTAssertEqual(cached.sticker, message.sticker)
        XCTAssertEqual(cached.messageType, .sticker)
    }

    // MARK: - Le lieu et les pièces scellés sont des clairs (#12526, #10789)

    func test_anEndToEndRow_isWrittenWithoutItsPlace() throws {
        let (_, queue) = try makeActor()
        var row = MessageRecordFactory.make(localId: "cid_p1", content: secret)
        row.isEncrypted = true
        row.encryptionMode = E2EEWire.mode
        row.locationJson = #"{"latitude":48.85837,"longitude":2.294481}"#

        try queue.write { db in try row.insert(db) }

        let stored = try queue.read { db in try Row.fetchOne(db, sql: "SELECT locationJson FROM messages") }
        XCTAssertNil(try XCTUnwrap(stored)["locationJson"] as String?, "le lieu ne vit qu'au coffre")
    }

    func test_aSealedPlaceAndPiecePosedInMemory_areCachedWithoutTheirClear() throws {
        var message = MeeshyMessage(id: "srv_p2", conversationId: "c1", content: E2EEWire.contentPlaceholder)
        message.isEncrypted = true
        message.encryptionMode = E2EEWire.mode
        message.adoptDecryptedContent("")
        message.location = SharedPlace(latitude: 48.85837, longitude: 2.294481, name: "chez Alice")
        message.attachments = [MeeshyMessageAttachment(
            id: "blob1", messageId: "srv_p2", fileName: "contrat.pdf", originalName: "contrat.pdf", mimeType: "application/pdf",
            fileUrl: "file:///clair/contrat.pdf", uploadedBy: "u1", createdAt: Date(), isEncrypted: true, encryptionMode: E2EEWire.mode
        )]

        let json = String(decoding: try JSONEncoder().encode(message), as: UTF8.self)
        let cached = try JSONDecoder().decode(MeeshyMessage.self, from: Data(json.utf8))

        for clear in ["chez Alice", "48.85", "contrat", "application/pdf", "clair"] { XCTAssertFalse(json.contains(clear), clear) }
        XCTAssertNil(cached.location)
        XCTAssertEqual(cached.attachments.map(\.id), ["blob1"], "le blob reste, sous sa forme opaque")
    }

    func test_aSealedNature_keepsNeitherTheStickerNorItsType() {
        let nature = LastMessageNature(messageType: "sticker", isEncrypted: false,
                                       sticker: ConversationPreviewSticker(emoji: "☀️"))

        let sealed = nature.sealedEndToEnd

        XCTAssertNil(sealed.sticker)
        XCTAssertEqual(sealed.messageType, "text")
        XCTAssertTrue(sealed.isEncrypted)
    }

    func test_theMigration_erasesTheStickerOfLegacyEndToEndRows_only() throws {
        let (_, queue) = try makeActor()
        let json = String(decoding: try JSONEncoder().encode(try sealedSticker()), as: UTF8.self)
        try queue.write { db in
            for id in ["cid_m1", "srv_m2"] {
                var row = MessageRecordFactory.make(localId: id, content: "")
                row.messageType = MeeshyMessage.MessageType.sticker.rawValue
                row.stickerJson = json
                try row.insert(db)
            }
            try db.execute(sql: "UPDATE messages SET isEncrypted = 1, encryptionMode = ? WHERE localId = 'cid_m1'",
                           arguments: [E2EEWire.mode])
            try MessagesEndToEndStickerSealMigration().migrate(db)
        }

        let rows = try storedStickerColumns(in: queue)
        XCTAssertNil(rows[0]["stickerJson"] as String?, "la ligne chiffrée d'une version antérieure perd sa référence")
        XCTAssertEqual(rows[0]["messageType"] as String?, "text")
        XCTAssertNotNil(rows[1]["stickerJson"] as String?, "une ligne en clair garde son sticker")
    }

    func test_theUpsert_comparesEndToEndRowsAsWritten_soASealedStickerDoesNotRewriteTheRowOnEverySync() throws {
        var stored = MessageRecordFactory.make(localId: "srv_u1", content: E2EEWire.contentPlaceholder)
        stored.isEncrypted = true
        stored.encryptionMode = E2EEWire.mode
        var served = stored
        served.content = "☀️ 31° \(Self.stickerSecret)"
        served.messageType = MeeshyMessage.MessageType.sticker.rawValue
        served.stickerJson = String(decoding: try JSONEncoder().encode(try sealedSticker()), as: UTF8.self)

        XCTAssertTrue(upsertMutatedFieldsEqual(stored, served), "rien de ce qui s'écrirait ne change")

        let clear = MessageRecordFactory.make(localId: "srv_u2", content: "")
        var clearServed = clear
        clearServed.stickerJson = served.stickerJson
        XCTAssertFalse(upsertMutatedFieldsEqual(clear, clearServed), "une ligne en clair qui gagne un sticker s'écrit")
    }

    // MARK: - Les pièces d'une ligne chiffrée (audit du 2026-12-23, constat 2)

    private func piece(mode: String?, url: String = "file:///coffre/contrat.pdf") -> MeeshyMessageAttachment {
        MeeshyMessageAttachment(
            id: "blob1", messageId: "srv_a1", fileName: "contrat.pdf", originalName: "contrat.pdf", mimeType: "application/pdf",
            fileUrl: url, uploadedBy: "u1", createdAt: Date(timeIntervalSince1970: 1_700_000_000), isEncrypted: mode != nil, encryptionMode: mode
        )
    }

    private func sealedRow(_ localId: String, serverId: String? = nil, pieces: [MeeshyMessageAttachment]?) throws -> MessageRecord {
        var row = MessageRecordFactory.make(localId: localId, content: E2EEWire.contentPlaceholder)
        row.serverId = serverId
        row.isEncrypted = true
        row.encryptionMode = E2EEWire.mode
        row.attachmentsJson = try pieces.map { try JSONEncoder().encode($0) }
        return row
    }

    private func storedPieces(in queue: DatabaseQueue) throws -> String {
        try queue.read { db in try Data.fetchAll(db, sql: "SELECT attachmentsJson FROM messages WHERE attachmentsJson IS NOT NULL") }
            .map { String(decoding: $0, as: UTF8.self) }.joined()
    }

    private func assertOpaque(_ column: String, file: StaticString = #filePath, line: UInt = #line) {
        for clear in ["contrat", "file:", "pdf"] { XCTAssertFalse(column.contains(clear), clear, file: file, line: line) }
        XCTAssertTrue(column.contains("blob1"), "le blob reste rattaché", file: file, line: line)
    }

    /// L'écho de ma pièce passait par du SQL brut, hors de l'encodage de `MessageRecord`.
    func test_theEchoOfMyPiece_isWrittenOpaque() async throws {
        let (actor, queue) = try makeActor()
        let row = try sealedRow("cid_a1", pieces: [piece(mode: nil)])
        try await queue.write { db in try row.insert(db) }

        try await actor.updateServerAckedFields(
            localId: "cid_a1", content: nil, attachmentsJson: try JSONEncoder().encode([piece(mode: E2EEWire.mode)]),
            reactionsJson: nil, pinnedAt: nil, pinnedBy: nil, isEdited: false, editedAt: nil, deletedAt: nil,
            deliveredCount: 0, readCount: 0, deliveredToAllAt: nil, readByAllAt: nil, updatedAt: Date()
        )

        assertOpaque(try storedPieces(in: queue))
    }

    func test_anEchoWithoutPieces_sealsTheLocalOnesTheRowStillHolds() async throws {
        let (actor, queue) = try makeActor()
        let row = try sealedRow("cid_a2", pieces: [piece(mode: nil)])
        try await queue.write { db in try row.insert(db) }

        try await actor.updateServerAckedFields(
            localId: "cid_a2", content: nil, attachmentsJson: nil, reactionsJson: nil, pinnedAt: nil, pinnedBy: nil,
            isEdited: false, editedAt: nil, deletedAt: nil, deliveredCount: 0, readCount: 0,
            deliveredToAllAt: nil, readByAllAt: nil, updatedAt: Date()
        )

        assertOpaque(try storedPieces(in: queue))
    }

    func test_updatingThePiecesOfAnEndToEndRow_isSealed_whateverItsWriterHolds() async throws {
        let (actor, queue) = try makeActor()
        let row = try sealedRow("cid_a3", serverId: "srv_a1", pieces: nil)
        try await queue.write { db in try row.insert(db) }

        try await actor.updateAttachmentsJson(localId: "cid_a3", attachmentsJson: try JSONEncoder().encode([piece(mode: E2EEWire.mode)]))

        assertOpaque(try storedPieces(in: queue))
    }

    func test_anAcknowledgedRow_neverKeepsALocalFile_butAPendingOneDoes_untilItLeaves() throws {
        let (_, queue) = try makeActor()
        let pending = try sealedRow("cid_a4", pieces: [piece(mode: nil)])
        try queue.write { db in try pending.insert(db) }
        XCTAssertTrue(try storedPieces(in: queue).contains("file:"), "la bulle en cours d'envoi relit son fichier (#12952)")

        var acked = pending
        acked.serverId = "srv_a4"
        let written = acked
        try queue.write { db in try written.update(db) }

        assertOpaque(try storedPieces(in: queue))
    }

    func test_aServedOpaquePiece_isWrittenAsServed_andAClearRowIsUntouched() throws {
        let served = MeeshyMessageAttachment(
            id: "blob2", messageId: "srv_a5", fileName: "e2ee_blob2.bin", mimeType: "application/octet-stream",
            fileUrl: "2026/10/u/e2ee_blob2.bin", uploadedBy: "u1", isEncrypted: true, encryptionMode: E2EEWire.mode
        )
        let row = try sealedRow("srv_a5", serverId: "srv_a5", pieces: [served])
        XCTAssertEqual(EndToEndDiskPlaintextLaw.sealed(row).attachmentsJson, row.attachmentsJson)

        var clear = MessageRecordFactory.make(localId: "srv_a6", content: "clair")
        clear.attachmentsJson = try JSONEncoder().encode([piece(mode: nil)])
        XCTAssertEqual(EndToEndDiskPlaintextLaw.sealed(clear).attachmentsJson, clear.attachmentsJson)
    }

    func test_aSealedFacet_carriesItsPiecesOpaque() {
        let facet = LastMessageFacet.sent(id: "cid_a7", text: "", at: Date(), attachments: [piece(mode: E2EEWire.mode)])

        let sealed = facet.sealedForEndToEnd(true)

        XCTAssertEqual(sealed.attachments.map(\.id), ["blob1"])
        XCTAssertFalse(sealed.attachments.contains { $0.originalName == "contrat.pdf" || $0.fileUrl.hasPrefix("file:") })
    }
}
