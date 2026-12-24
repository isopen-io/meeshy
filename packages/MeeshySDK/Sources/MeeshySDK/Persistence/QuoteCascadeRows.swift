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
        let released = try releaseReplies(ofSilent: silent, ofUnknown: Set(deadIds).subtracting(dead.flatMap(identifiers)), in: db)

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
            doomed: (diedWithTheirQuote + citers).map(\.localId), releasedIn: Set(released.map(\.conversationId))
        )
    }

    private static func identifiers(of record: MessageRecord) -> [String] {
        [record.localId, record.serverId].compactMap { $0 }
    }

    /// Un message que cet appareil ne tient plus est annoncé mort sans dire de
    /// quoi : la citation gravée répond. Une nature jamais déclarée reste celle
    /// d'une flamme, comme avant.
    private static func releaseReplies(
        ofSilent silent: Set<String>, ofUnknown unknown: Set<String>, in db: Database
    ) throws -> [MessageRecord] {
        try MessageLifetimeStore.withdrawQuotes(of: Array(silent), in: db)
            + MessageLifetimeStore.withdrawQuotes(of: Array(unknown), in: db) { reply in
                guard let blob = reply.replyToJson,
                      let quote = try? JSONDecoder().decode(ReplyReference.self, from: blob) else { return false }
                return quote.quotedExitNature == .ordinary
            }
    }

    /// L'échéance qu'une ligne hérite de sa chaîne citée, chaque maillon relu
    /// en base par son id local OU serveur.
    private static func inheritedDeath(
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
