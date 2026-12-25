import Foundation
import GRDB

/// **La citation gravée d'une réponse, quand `message:edited` la ressert**
/// (#26334) : elle suit ce que la charge en dit, jamais au-delà de ce que la
/// base sait déjà du message cité (supprimé, ou parti).
enum ServedQuoteColumn {

    static func write(_ served: ServedQuote, of reply: MessageRecord, departed: Set<String>, in db: Database) throws {
        guard served != .untouched else { return }
        let held = reply.replyToJson.flatMap { try? JSONDecoder().decode(ReplyReference.self, from: $0) }
        let quoted = try QuotedMessageStanding.read(reply.replyToId, departed: departed, in: db)
        let next = quoted.hasLeft ? nil : served.adopted(over: held).map { quote in
            quote.isQuotedMessageDeleted ? quote : quoted.deletedAt.map { quote.tombstoned(at: $0) } ?? quote
        }
        guard next != held || (next == nil && reply.replyToJson != nil) else { return }
        try db.execute(
            sql: "UPDATE messages SET replyToJson = ? WHERE localId = ?",
            arguments: [try next.map { try JSONEncoder().encode($0) }, reply.localId]
        )
    }
}
