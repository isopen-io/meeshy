import Foundation
import GRDB

/// Les tables filles d'un message (traductions, transcriptions, audios
/// traduits, correspondances d'identifiant, tentatives d'envoi) : un message
/// retiré n'y laisse aucun orphelin. Un seul site pour les trois retraits qui le
/// recopiaient.
///
/// **Deux espaces d'identifiants, les deux se purgent.** Les tables d'enrichissement sont rangées sous
/// l'identifiant SERVEUR (`TranslationRecordWriter`, `MessageEnrichmentWriter`), alors que la ligne d'un message
/// envoyé d'ici garde son `localId` optimiste `cid_*` : purger par le seul `localId` laissait en clair la traduction
/// d'un message que l'utilisateur venait de supprimer pour lui. `pending_ids` et `send_attempts` restent clées sur
/// le `localId` RÉEL (grdb-02, grdb-09).
enum MessageChildRows {
    private static let enrichmentTables = ["message_translations", "message_transcriptions", "message_audio_translations"]
    private static let chunkSize = 200

    static func delete(ofLocalIds localIds: [String], in db: Database) throws {
        guard !localIds.isEmpty else { return }
        for start in stride(from: 0, to: localIds.count, by: chunkSize) {
            try deleteChunk(Array(localIds[start..<min(start + chunkSize, localIds.count)]), in: db)
        }
    }

    private static func deleteChunk(_ localIds: [String], in db: Database) throws {
        let localPlaceholders = placeholders(localIds.count)
        let serverIds = try String.fetchAll(
            db,
            sql: "SELECT serverId FROM messages WHERE localId IN (\(localPlaceholders)) AND serverId IS NOT NULL",
            arguments: StatementArguments(localIds)
        )
        let keys = Array(Set(localIds + serverIds))
        let keyPlaceholders = placeholders(keys.count)
        let keyArguments = StatementArguments(keys + keys)
        for table in enrichmentTables {
            try db.execute(
                sql: """
                    DELETE FROM \(table)
                    WHERE messageLocalId IN (\(keyPlaceholders)) OR messageServerId IN (\(keyPlaceholders))
                    """,
                arguments: keyArguments
            )
        }
        for table in ["pending_ids", "send_attempts"] {
            try db.execute(
                sql: "DELETE FROM \(table) WHERE localId IN (\(localPlaceholders))",
                arguments: StatementArguments(localIds)
            )
        }
    }

    private static func placeholders(_ count: Int) -> String {
        Array(repeating: "?", count: count).joined(separator: ",")
    }
}
