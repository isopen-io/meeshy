import Foundation
import GRDB

/// Un message que sa durée de vie vient de retirer de la base (#26334).
public struct DepartedMessage: Sendable, Equatable {
    public let localId: String
    public let serverId: String?
    public let conversationId: String

    public init(localId: String, serverId: String?, conversationId: String) {
        self.localId = localId
        self.serverId = serverId
        self.conversationId = conversationId
    }

    /// L'identifiant que nomment les caches, les favoris et les notifications.
    public var id: String { serverId ?? localId }
}

extension Sequence where Element == DepartedMessage {
    /// Ce qui est parti, par conversation, sous ses deux identifiants : un fil
    /// ouvert nomme encore un envoi par celui qu'il lui a donné.
    public var idsByConversation: [String: Set<String>] {
        Dictionary(grouping: self, by: \.conversationId).mapValues { departed in
            Set(departed.flatMap { [$0.localId, $0.serverId].compactMap { $0 } })
        }
    }
}

/// **Le départ, dans la base, d'un message au bout de sa durée de vie** (#26334) :
/// la ligne part avec ses tables filles et son index de recherche, les réponses
/// restent sans leur citation. Le clair d'un message chiffré de bout en bout
/// reste au coffre : l'échéance vient de la passerelle, qui pourrait déclarer
/// échu n'importe quel message pour faire effacer la seule copie (#13103).
public struct MessageLifetimeStore: Sendable {
    static let batch = 500
    let persistence: MessagePersistenceActor

    public init(persistence: MessagePersistenceActor) {
        self.persistence = persistence
    }

    /// Retire les messages dont l'échéance est passée, `batch` au plus, et dit
    /// lesquels. L'appelant recommence tant que `nextDeadline` est passée : ce
    /// qu'une passe a retiré se dit même quand la suivante échoue.
    @discardableResult
    public func sweep(now: Date = Date()) async throws -> [DepartedMessage] {
        let departed = try await persistence.dbWriter.write { db in try Self.removeLapsed(at: now, in: db) }
        postMessagesLeft(departed)
        return departed
    }

    /// La plus proche des échéances que la base connaît, passées comprises.
    public func nextDeadline() async throws -> Date? {
        try await persistence.dbWriter.read { db -> Date? in
            let served = try Date.fetchOne(db, sql: "SELECT MIN(lifetimeEndsAt) FROM messages WHERE lifetimeSeconds IS NOT NULL")
            let counted = try Row.fetchAll(db, sql: """
                SELECT lifetimeSeconds, lifetimeEndsAt, deliveredToAllAt FROM messages
                WHERE lifetimeSeconds IS NOT NULL AND lifetimeEndsAt IS NULL AND deliveredToAllAt IS NOT NULL
                """).compactMap(Self.leavesAt).min()
            return [served, counted].compactMap { $0 }.min()
        }
    }

    private static func removeLapsed(at now: Date, in db: Database) throws -> [DepartedMessage] {
        let left = try lapsed(at: now, in: db)
        guard !left.isEmpty else { return [] }
        let localIds = left.map(\.localId)
        try withdrawQuotes(of: left.flatMap { [$0.localId, $0.serverId].compactMap { $0 } }, in: db)
        for localId in localIds { try MessageContentErasure.eraseTranslations(localId, in: db) }
        try MessageChildRows.delete(ofLocalIds: localIds, in: db)
        try MessagePlaintextErasures.record(localIds, cause: .expired, in: db)
        _ = try MessageRecord.filter(localIds.contains(Column("localId"))).deleteAll(db)
        return left
    }

    private static func lapsed(at now: Date, in db: Database) throws -> [DepartedMessage] {
        try Row.fetchAll(db, sql: """
            SELECT localId, serverId, conversationId, lifetimeSeconds, lifetimeEndsAt, deliveredToAllAt FROM messages
            WHERE lifetimeSeconds IS NOT NULL
            AND (lifetimeEndsAt <= ? OR (lifetimeEndsAt IS NULL AND deliveredToAllAt IS NOT NULL))
            """, arguments: [now])
            .filter { row in leavesAt(row).map { $0 <= now } ?? false }
            .prefix(batch)
            .map { DepartedMessage(localId: $0["localId"], serverId: $0["serverId"], conversationId: $0["conversationId"]) }
    }

    /// `MessageRecord.leavesAt`, sans décoder la ligne entière.
    private static func leavesAt(_ row: Row) -> Date? {
        ServedMessageLifetime(seconds: row["lifetimeSeconds"], endsAt: row["lifetimeEndsAt"])?
            .counted(from: row["deliveredToAllAt"]).endsAt
    }

    /// Les réponses à ces messages (leurs identifiants locaux ET serveur)
    /// restent, sans leur citation. Elles gardent `replyToId` : le clair d'une
    /// réponse chiffrée s'y rattache. Rend les réponses concernées.
    @discardableResult
    static func withdrawQuotes(
        of ids: [String], in db: Database, where matches: (MessageRecord) -> Bool = { _ in true }
    ) throws -> [MessageRecord] {
        guard !ids.isEmpty else { return [] }
        let replies = try MessageRecord.filter(ids.contains(Column("replyToId"))).fetchAll(db).filter(matches)
        for var reply in replies where reply.replyToJson != nil {
            reply.replyToJson = nil
            reply.updatedAt = Date()
            reply.changeVersion += 1
            try reply.update(db)
        }
        return replies
    }
}

/// Ce que la base sait du message qu'une réponse servie cite. Une réponse
/// ingérée APRÈS la suppression de son parent ne regrave pas son texte, même si
/// le fil le sert encore (passerelle antérieure à #7927) ; après son départ au
/// bout de sa durée de vie, elle n'a plus de citation.
struct QuotedMessageStanding: Sendable, Equatable {
    var deletedAt: Date?
    var hasLeft = false

    static func read(_ replyToId: String?, now: Date = Date(), in db: Database) throws -> QuotedMessageStanding {
        guard let replyToId,
              let row = try MessageRecord
                .filter(Column("localId") == replyToId || Column("serverId") == replyToId)
                .fetchOne(db)
        else { return QuotedMessageStanding() }
        return QuotedMessageStanding(deletedAt: row.deletedAt, hasLeft: row.hasLeftWithItsLifetime(at: now))
    }
}
