import Foundation
import GRDB
import os

/// **Jette, en SQL BRUT, toute ligne d'outbox dont ce build ne connaît pas le
/// `kind`** (#24931, #24932).
///
/// `outbox.kind` porte le `rawValue` d'`OutboxKind`, et `OutboxRecord` se
/// décode par `Codable` : un cas retiré rend INDÉCODABLE toute ligne qu'une
/// version antérieure a gravée avec lui. Ce qui coûte n'est pas cette ligne —
/// c'est que son voisinage parte avec elle. `OutboxFlusher.drainDueRows` et
/// `OfflineQueue.bootRecovery` lisent tous deux leur lot par un `fetchAll` ;
/// une seule ligne illisible le fait lever, les deux `catch` rendent un lot
/// vide, et la file entière cesse de partir — messages non envoyés compris —
/// sans que rien ne rougisse.
///
/// Trois propriétés, et chacune répond à une façon de rater ce défaut :
///
/// 1. **En SQL brut.** Rien ne se décode : c'est la seule lecture qu'une ligne
///    illisible ne peut pas faire tomber. Un filtre posé sur une requête
///    `OutboxRecord` aurait eu à décoder pour compter.
/// 2. **Avant toute lecture décodée.** La purge ouvre `bootRecovery`, qui est
///    le seul point que le démarrage ET le retour en avant-plan traversent
///    tous les deux. Placée après, elle aurait été protégée par le site
///    qu'elle protège.
/// 3. **Dérivée de `OutboxKind.allCases`**, jamais d'une liste des genres
///    retirés ce jour-là. Une liste choisie à la main n'atteint pas ce qu'elle
///    ne nomme pas : le retrait suivant n'aurait rien à se rappeler, et une
///    migration ponctuelle ne couvrirait que sa propre version.
///
/// Ce n'est donc PAS une `DatabaseMigration` : une migration tourne une fois,
/// sur la liste qu'on lui a écrite. Celle-ci tourne à chaque démarrage et sait
/// ce que le build sait, ce qui est une propriété et non un inventaire.
///
/// Jeter est le seul traitement possible, et c'est ce que les deux issues
/// demandent : une ligne d'un genre inconnu ne peut ni se dispatcher (aucune
/// branche ne la porte), ni s'afficher (aucune surface ne la nomme), ni se
/// rejouer. La garder reviendrait à garder la panne.
enum OutboxUnknownKindPurge {

    /// Les lignes jetées, et les genres qu'elles portaient — le second sert le
    /// journal, parce qu'un compte seul ne dit pas d'où venait la panne.
    struct Outcome: Equatable {
        let discarded: Int
        let kinds: [String]

        static let nothingToDo = Outcome(discarded: 0, kinds: [])
    }

    /// À appeler dans une transaction d'écriture, avant toute lecture décodée.
    static func run(_ db: Database, log: Logger) throws -> Outcome {
        let known = OutboxKind.allCases.map(\.rawValue)
        // `allCases` est non vide par construction (l'énumération a des cas) ;
        // un `NOT IN ()` vide jetterait la file ENTIÈRE, donc la garde est
        // écrite plutôt que supposée.
        guard !known.isEmpty else { return .nothingToDo }
        let placeholders = Array(repeating: "?", count: known.count).joined(separator: ",")
        let arguments = StatementArguments(known)

        let unknown = try String.fetchAll(
            db,
            sql: "SELECT DISTINCT kind FROM outbox WHERE kind NOT IN (\(placeholders))",
            arguments: arguments
        )
        guard !unknown.isEmpty else { return .nothingToDo }

        try db.execute(
            sql: "DELETE FROM outbox WHERE kind NOT IN (\(placeholders))",
            arguments: arguments
        )
        let discarded = db.changesCount
        log.warning(
            "Outbox: \(discarded, privacy: .public) row(s) discarded, kind(s) unknown to this build: \(unknown.sorted().joined(separator: ", "), privacy: .public)"
        )
        return Outcome(discarded: discarded, kinds: unknown.sorted())
    }
}
