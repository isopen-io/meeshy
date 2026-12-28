import Foundation
import GRDB

/// LES LIGNES D'UNE MUTATION dans l'outbox : les écrire, les retirer, savoir si l'une est encore en route.
///
/// `OfflineQueue` décide QUAND ; ce type ne connaît que la table, donc un magasin qui survit à la mort de l'app.
struct OutboxRows {
    let pool: any DatabaseWriter

    struct Mutation: Sendable {
        let id: String
        let kind: OutboxKind
        let anchor: String
        let clientMutationId: String
        let payload: Data
        let firstAttemptAt: Date
    }

    /// Écrit la ligne et rend les identifiants de celles qu'elle remplace.
    func insert(_ mutation: Mutation) async throws -> [String] {
        let scope = OutboxMutationRules.coalescingScope(kind: mutation.kind)
        let now = Date()
        return try await pool.write { db -> [String] in
            let coalesced = try scope == .none
                ? OutboxCoalescing.Outcome(payload: mutation.payload, superseded: [])
                : OutboxCoalescing.supersedeStaleRows(
                    in: db, kind: mutation.kind, anchor: mutation.anchor, newest: mutation.payload,
                    cmid: mutation.clientMutationId, scope: scope
                )
            try OutboxRecord(
                id: mutation.id,
                kind: mutation.kind,
                conversationId: mutation.anchor,
                messageLocalId: nil,
                clientMessageId: mutation.clientMutationId,
                payload: coalesced.payload,
                status: .pending,
                createdAt: now,
                nextAttemptAt: mutation.firstAttemptAt
            ).insert(db)
            return coalesced.superseded
        }
    }

    /// Une ligne que le flusher tient déjà (`inflight`) lui reste : il la conclut.
    func remove(_ outboxId: String) async throws {
        _ = try await pool.write { db in
            try OutboxRecord
                .filter(Column("id") == outboxId)
                .filter(Column("status") != OutboxStatus.inflight.rawValue)
                .deleteAll(db)
        }
    }

    /// `.exhausted` est EXCLU : le flusher a renoncé sur cette ligne, elle n'ira nulle part sans une reprise manuelle
    /// depuis la pastille de synchro. La compter figerait le geste de l'auteur sur une ligne morte.
    func holdsUnsent(kind: OutboxKind, anchor: String) async throws -> Bool {
        let enRoute = [OutboxStatus.pending, .inflight, .failed].map(\.rawValue)
        return try await pool.read { db in
            try OutboxRecord
                .filter(Column("kind") == kind.rawValue)
                .filter(Column("conversationId") == anchor)
                .filter(enRoute.contains(Column("status")))
                .fetchCount(db) > 0
        }
    }
}
