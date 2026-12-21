import Foundation
import Combine
import GRDB
import os

extension OfflineQueue {
    // MARK: - Offline Draft Recovery (createPost / status / reel)

    public func recoverLastUnsentPost(
        matchingTypes types: Set<String>,
        olderThan threshold: TimeInterval
    ) async -> RecoveredOfflinePost? {
        guard let pool = outboxPool else { return nil }
        let normalizedTypes = Set(types.map { $0.uppercased() })
        let cutoff = Date().addingTimeInterval(-threshold)
        let records: [OutboxRecord]
        do {
            records = try await pool.read { db in
                try OutboxRecord
                    .filter(Column("kind") == OutboxKind.createPost.rawValue)
                    .filter([
                        OutboxStatus.pending.rawValue,
                        OutboxStatus.inflight.rawValue,
                        OutboxStatus.failed.rawValue,
                        OutboxStatus.exhausted.rawValue
                    ].contains(Column("status")))
                    .order(Column("createdAt").desc)
                    .fetchAll(db)
            }
        } catch {
            // L'utilisateur perd la proposition de restauration de son
            // brouillon : la panne doit être traçable.
            logger.error("recoverLastUnsentPost read failed — no draft offered for recovery: \(error.localizedDescription, privacy: .public)")
            records = []
        }

        for record in records {
            // "Not sent within the minute → offline": only rows stuck longer than
            // the threshold qualify; a just-enqueued row is still actively sending.
            guard record.createdAt <= cutoff else { continue }
            guard let draft = RecoveredOfflinePost(record: record) else {
                logger.error("recoverLastUnsentPost: skipping undecodable draft \(record.id, privacy: .public)")
                continue
            }
            guard normalizedTypes.contains(draft.type) else { continue }
            return draft
        }
        return nil
    }

    /// Délègue à `cancelPendingPublication` (#10321) : une ligne EN VOL n'est
    /// plus supprimée sous les pieds du téléverseur, elle est marquée.
    public func cancelCreatePost(clientMutationId cmid: String) async {
        _ = await cancelPendingPublication(clientMutationId: cmid)
    }

    // MARK: - Boot Recovery

    /// Boot-time crash recovery: any record left in `.inflight` from a previous
    /// process — the app crashed mid-dispatch — is reset to `.pending` so the
    /// flusher will pick it back up. Idempotent dedup on the gateway
    /// (`MessagingService.handleMessage` catch-P2002, see Phase 4 §6.2)
    /// guarantees that a message which actually reached the server before the
    /// crash will not produce a duplicate at replay time.
    ///
    /// Audio sweep: any `.pending` record whose `OfflineQueueItem.localAudioPath`
    /// no longer exists on disk (e.g. crash between Phase A INSERT and Phase B
    /// file copy) is marked `.failed` since the underlying audio bytes are
    /// gone and the record can never succeed.
    @discardableResult
    public func bootRecovery() async throws -> BootRecoveryReport {
        guard let pool = outboxPool else { throw OfflineQueueError.poolNotConfigured }
        let dec = decoder
        let log = logger
        var report = BootRecoveryReport()
        let warm = hasRecoveredThisProcess
        hasRecoveredThisProcess = true
        let staleCutoff = Date().addingTimeInterval(-OutboxFlusher.staleInflightReclaimSeconds)
        do {
            report = try await pool.write { db in
                var local = BootRecoveryReport()
                // #24931 — en SQL BRUT et EN PREMIER : une ligne dont le `kind`
                // est inconnu de ce build fait lever tout `fetchAll` de la
                // file, y compris les deux de cette fonction. Purgée après, la
                // purge serait protégée par le site qu'elle protège.
                local.unknownKindDiscarded = try OutboxUnknownKindPurge.run(db, log: log).discarded
                var inflightQuery = OutboxRecord
                    .filter(Column("status") == OutboxStatus.inflight.rawValue)
                if warm {
                    inflightQuery = inflightQuery.filter(Column("updatedAt") < staleCutoff)
                } else {
                    // Premier passage, en tâche détachée de basse priorité : un
                    // flush a pu réclamer sa ligne AVANT lui. Seules les lignes
                    // réclamées avant le lancement du processus sont orphelines.
                    inflightQuery = inflightQuery.filter(Column("updatedAt") < Self.processLaunchDate)
                }
                let inflight = try inflightQuery.fetchAll(db)
                for record in inflight {
                    try db.execute(sql: """
                        UPDATE outbox
                        SET status = ?, lastError = ?, updatedAt = ?
                        WHERE id = ?
                        """, arguments: [
                            OutboxStatus.pending.rawValue,
                            "Reset on boot after presumed crash",
                            Date(),
                            record.id
                        ])
                    local.inflightReset += 1
                }

                let orphans = try OutboxMissingFileSweep.run(db, decoder: dec, log: log)
                local.audioOrphanFailed = orphans.audioOrphans
                local.mediaOrphanFailed = orphans.mediaOrphans

                return local
            }
        } catch {
            throw OfflineQueueError.writeFailed(underlying: error)
        }
        if report.inflightReset > 0 || report.audioOrphanFailed > 0 {
            logger.info("Boot recovery: reset \(report.inflightReset) inflight, marked \(report.audioOrphanFailed) audio orphans failed")
        }
        // #5965 — la file se BORNE ici, et pas seulement au démarrage : ce point
        // est le seul que le boot ET le retour en avant-plan traversent tous
        // les deux. Une ligne définitivement morte y sort de la file (voir
        // `purgeDiscardableTerminalRows`, qui ne jette que ce qu'aucune surface
        // ne relit plus).
        await purgeDiscardableTerminalRows()
        return report
    }

    public struct BootRecoveryReport: Sendable, Equatable {
        public var inflightReset: Int = 0
        public var audioOrphanFailed: Int = 0
        public var mediaOrphanFailed: Int = 0
        /// Lignes jetées parce que leur `kind` n'est plus déclaré (#24931).
        /// Non nul veut dire qu'une version antérieure avait gravé un genre
        /// depuis retiré — et que la file était gelée jusqu'à ce démarrage.
        public var unknownKindDiscarded: Int = 0
        public init() {}
    }
}
