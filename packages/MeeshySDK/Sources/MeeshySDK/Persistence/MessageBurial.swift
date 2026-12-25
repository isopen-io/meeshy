import Foundation
import GRDB

/// **Un message supprimé pour tous ne redevient pas lisible par une charge servie** (#26403).
///
/// Une charge peut être plus vieille que la suppression : dépôt de l'extension de notification lu à la relance, page en
/// vol, modification tardive, écho d'un envoi. Elle ne dit rien d'une suppression qu'elle ignore. Seul `markUndeleted`
/// rétablit la ligne, sauf une suppression demandée d'ici que le serveur n'a JAMAIS acceptée (`confirmed = 0`) : il la
/// rattrape, sinon l'auteur croirait supprimé ce que les autres lisent encore.
enum MessageBurial {

    static func buries(_ row: MessageRecord, under api: APIMessage, in db: Database) throws -> Bool {
        guard row.deletedAt != nil, api.deletedAt == nil else { return false }
        return try !awaitsTheServer([row.localId, row.serverId].compactMap { $0 }, in: db)
    }

    static func awaitsTheServer(_ keys: [String], in db: Database) throws -> Bool {
        try deletionRecorded(keys, confirmed: false, in: db)
    }

    static func deletionRecorded(_ keys: [String], confirmed: Bool, in db: Database) throws -> Bool {
        let places = keys.map { _ in "?" }.joined(separator: ",")
        return try Bool.fetchOne(
            db,
            sql: """
                SELECT EXISTS (SELECT 1 FROM \(MessagePlaintextErasures.table)
                WHERE cause = '\(MessagePlaintextErasures.Cause.deleted.rawValue)' AND confirmed = ? AND messageKey IN (\(places)))
                """,
            arguments: [confirmed] + StatementArguments(keys)
        ) ?? false
    }
}

extension MessagePlaintextErasureQueue {
    /// Parmi ces identifiants serveur, ceux des messages supprimés pour tous, que la ligne soit ici ou que seule sa
    /// suppression y soit arrivée.
    public func buried(among serverIds: [String]) async throws -> Set<String> {
        try await dbWriter.read { db in
            try Set(serverIds.filter { id in
                guard let row = try MessageRecord.filter(Column("localId") == id || Column("serverId") == id).fetchOne(db) else {
                    return try MessageBurial.deletionRecorded([id], confirmed: true, in: db)
                }
                guard row.deletedAt != nil else { return false }
                return try !MessageBurial.awaitsTheServer([row.localId, row.serverId].compactMap { $0 }, in: db)
            })
        }
    }
}
