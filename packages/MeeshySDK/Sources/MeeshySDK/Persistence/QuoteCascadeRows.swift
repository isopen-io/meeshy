import Foundation
import GRDB

/// **Ce que la mort d'un message fait de ses réponses, dans la base** (#10433,
/// #26334) : une flamme les emporte, une durée de vie les laisse sans citation.
enum QuoteCascadeRows {

    struct Outcome: Sendable {
        /// Identifiants locaux des lignes à purger.
        let doomed: [String]
        /// Conversations où une réponse vient de perdre sa citation.
        let releasedIn: Set<String>
        /// Les messages absents d'ici que leurs réponses disent partis au bout de leur durée de vie.
        let departed: [DepartedMessage]
    }

    static func settle(
        deadIds: [String],
        in db: Database,
        ledger: EphemeralReceiptRecording,
        now: Date
    ) throws -> Outcome {
        let dead = try MessageRecord
            .filter(deadIds.contains(Column("localId")) || deadIds.contains(Column("serverId")))
            .fetchAll(db)
        let diedWithTheirQuote = try dead.filter { record in
            guard let death = try inheritedDeath(of: record, in: db, ledger: ledger, now: now) else { return false }
            return death <= now
        }
        let taken = Set(diedWithTheirQuote.map(\.localId))
        let silent = Set(dead.filter { $0.leavesItsReplies && !taken.contains($0.localId) }.flatMap(identifiers))
        let orphans = try releaseReplies(ofUnknown: Set(deadIds).subtracting(dead.flatMap(identifiers)), in: db)
        let released = try MessageLifetimeStore.withdrawQuotes(of: Array(silent), in: db) + orphans

        let roots = Set(deadIds + dead.flatMap(identifiers))
        var seen = roots.union(released.map(\.localId))
        var frontier = Array(roots.subtracting(silent))
        var citers: [MessageRecord] = []
        for _ in 0..<QuoteCascade.maxDepth where !frontier.isEmpty {
            let fresh = try MessageRecord
                .filter(frontier.contains(Column("replyToId")))
                .fetchAll(db)
                .filter { !seen.contains($0.localId) }
            citers += fresh
            frontier = fresh.flatMap(identifiers)
            seen.formUnion(frontier)
        }
        return Outcome(
            doomed: (diedWithTheirQuote + citers).map(\.localId),
            releasedIn: Set(released.map(\.conversationId)),
            departed: orphans.compactMap { reply in
                reply.replyToId.map { DepartedMessage(localId: $0, serverId: $0, conversationId: reply.conversationId) }
            }
        )
    }

    private static func identifiers(of record: MessageRecord) -> [String] {
        [record.localId, record.serverId].compactMap { $0 }
    }

    /// Un message que cet appareil ne tient plus est annoncé mort sans dire de
    /// quoi : la citation gravée répond. Seule une citation qui se déclare de
    /// flamme part avec elle ; une nature que le fil n'a pas dite n'en est pas
    /// une.
    private static func releaseReplies(ofUnknown unknown: Set<String>, in db: Database) throws -> [MessageRecord] {
        try MessageLifetimeStore.withdrawQuotes(of: Array(unknown), in: db) { reply in
            guard let blob = reply.replyToJson,
                  let quote = try? JSONDecoder().decode(ReplyReference.self, from: blob) else { return true }
            return !quote.declaresEphemeralQuote
        }
    }

    /// L'échéance qu'une ligne hérite de sa chaîne citée, chaque maillon relu
    /// en base par son id local OU serveur.
    static func inheritedDeath(
        of record: MessageRecord,
        in db: Database,
        ledger: EphemeralReceiptRecording,
        now: Date
    ) throws -> Date? {
        guard record.replyToId != nil else { return nil }
        let start = QuoteCascade.link(for: record, ledger: ledger, now: now)
        return QuoteCascade.inheritedDeath(of: start) { id in
            let row = try? MessageRecord
                .filter(Column("localId") == id || Column("serverId") == id)
                .fetchOne(db)
            return row.map { QuoteCascade.link(for: $0, ledger: ledger, now: now) }
        }
    }
}
