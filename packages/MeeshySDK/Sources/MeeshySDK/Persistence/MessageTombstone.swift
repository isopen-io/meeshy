import Foundation
import GRDB

/// **Un message supprimé le reste** (#26403), quoi que dise une charge composée avant sa suppression.
///
/// Une seule charge peut le rendre : celle que le serveur sert encore longtemps après une suppression demandée d'ici et
/// qu'il n'a jamais acceptée (app quittée pendant la demande). L'auteur doit alors revoir ce que les autres lisent toujours.
enum MessageTombstone {
    /// Tant que la demande peut encore aboutir, une page partie avant elle ne prouve rien : la durée d'une requête.
    static let requestWindow: TimeInterval = 120

    /// La pierre tombale de `existing` tient-elle face à `api` ?
    static func stands(_ existing: MessageRecord, against api: APIMessage, now: Date = Date(), in db: Database) throws -> Bool {
        guard let deletedAt = existing.deletedAt, api.deletedAt == nil else { return false }
        guard now.timeIntervalSince(deletedAt) > requestWindow else { return true }
        return try !MessagePlaintextErasures.deletionIsUnanswered(for: existing, in: db)
    }

    /// La ligne ne prend de la charge que son identité et sa place dans le fil.
    static func kept(_ existing: MessageRecord, api: APIMessage) -> MessageRecord {
        var row = existing
        row.serverId = api.id
        row.createdAt = api.createdAt
        row.sentAt = api.createdAt
        row.cachedTimeString = MessageRecord.computeTimeString(for: api.createdAt)
        row.servedClientMessageId = api.clientMessageId ?? row.servedClientMessageId
        return row
    }
}

/// Les messages que la base tient pour supprimés : ce qu'une source d'avant leur suppression ne doit plus repeindre.
public struct MessageTombstones: Sendable {
    private let reader: any DatabaseReader

    public init(reading reader: any DatabaseReader) {
        self.reader = reader
    }

    /// Ceux de ces messages qui sont supprimés, par leur id serveur : leur ligne le dit, ou seule leur suppression est
    /// arrivée ici, avant eux.
    public func ids(among serverIds: [String]) async throws -> Set<String> {
        try await reader.read { db in
            let rows = try MessageRecord
                .filter(serverIds.contains(Column("serverId")) || serverIds.contains(Column("localId")))
                .fetchAll(db)
            let known = Set(rows.flatMap { [$0.localId, $0.serverId].compactMap { $0 } })
            let announced = try MessagePlaintextErasures.confirmedDeletions(among: serverIds.filter { !known.contains($0) }, in: db)
            return announced.union(rows.filter { $0.deletedAt != nil }.compactMap(\.serverId))
        }
    }
}
