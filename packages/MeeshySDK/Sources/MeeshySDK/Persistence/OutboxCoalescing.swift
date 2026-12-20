import Foundation
import GRDB

/// **L'enfilage « dernier état gagnant »** : une nouvelle intention remplace les
/// lignes `.pending` / `.failed` que `OutboxMutationRules.coalescingScope`
/// déclare être LE MÊME GESTE — de même genre et de même ancre, plus, quand
/// l'ancre ne suffit pas à nommer le geste, de mêmes clés de payload.
///
/// **Deux genres ne JETTENT pas ce qu'ils remplacent, ils le PLIENT.**
/// `.markAsRead` (outbox-05) : ses messageIds sont des REÇUS de lecture exacte,
/// pas un état à jeter — ils sont fusionnés (union) dans le payload survivant.
/// `.updateProfile` (#24933) : un enregistrement OMET les champs intacts, donc
/// la ligne survivante porte la fusion clé par clé des corps. Dans les deux cas
/// le pli se fait AVANT la suppression des lignes périmées.
///
/// Les cmid des lignes remplacées remontent (#16010) : elles n'auront jamais
/// d'issue, et ceux qui les observent doivent être relâchés par l'appelant.
enum OutboxCoalescing {
    struct Outcome {
        let payload: Data
        let superseded: [String]
    }

    static func supersedeStaleRows(in db: Database, kind: OutboxKind, anchor: String,
                                   newest: Data, cmid: String,
                                   scope: OutboxMutationRules.CoalescingScope) throws -> Outcome {
        // Ordonnées de la PLUS ANCIENNE à la plus récente : les deux genres qui
        // PLIENT leur charge au lieu de la jeter fusionnent dans cet ordre, et
        // un pli dont l'ordre dépend de ce que SQLite rend ce jour-là ferait
        // gagner un champ ancien sur un champ récent.
        let candidates: [OutboxRecord] = try OutboxRecord
            .filter(Column("kind") == kind.rawValue)
            .filter(Column("conversationId") == anchor)
            .filter([OutboxStatus.pending.rawValue, OutboxStatus.failed.rawValue].contains(Column("status")))
            .order(Column("createdAt"))
            .fetchAll(db)
        // L'ancre ne nomme pas toujours le geste : une réaction de commentaire
        // y porte son postId, et le discriminant est dans le payload (#24817).
        // Il se filtre APRÈS la lecture, jamais dans le `where` — le payload
        // est un blob, que SQLite ne sait pas interroger ici.
        let stale: [OutboxRecord]
        switch scope {
        case .none, .anchor:
            stale = candidates
        case .anchorAndPayloadKeys(let keys):
            stale = candidates.filter {
                OutboxMutationRules.payloadsDesignateSameGesture($0.payload, newest, keys: keys)
            }
        }
        guard !stale.isEmpty else { return Outcome(payload: newest, superseded: []) }
        let payload: Data
        switch kind {
        case .markAsRead:
            payload = OutboxMutationRules.mergeMarkAsReadPayloads(newest: newest, stale: stale.map(\.payload))
        case .updateProfile:
            payload = OutboxMutationRules.mergeUpdateProfilePayloads(newest: newest, stale: stale.map(\.payload))
        default:
            payload = newest
        }
        try OutboxRecord.filter(stale.map(\.id).contains(Column("id"))).deleteAll(db)
        return Outcome(payload: payload, superseded: stale.map(\.clientMessageId).filter { $0 != cmid })
    }
}
