import Foundation
import GRDB
import os

/// **Une ligne d'envoi dont les octets ont disparu du disque est TERMINALE**
/// (R-OB4, S6).
///
/// Un plantage entre l'`INSERT` de la ligne et la copie du fichier laisse un
/// envoi qui référence des octets qui n'ont jamais atterri : il ne pourra
/// jamais réussir. Le marquer `.exhausted` — et non `.failed` — est ce qui le
/// fait sortir : le flusher ne reprend jamais un `.failed`, et le ramasse-miettes
/// ne le réclame pas non plus, si bien qu'il fuirait dans l'outbox et dans la
/// pastille de synchro à chaque session. Sans la branche MÉDIA, un envoi de
/// photo ou de vidéo aux fichiers évanouis restait `.pending` et brûlait cinq
/// tentatives de téléversement — ou partait en message PARTIEL si seuls
/// certains fichiers avaient survécu.
///
/// Extrait de `OfflineQueue.bootRecovery` (#24931) : ce balayage est une
/// responsabilité à part — « les octets promis sont-ils là ? » — et le garder
/// inline tenait la fonction à 102 lignes, donc hors du budget de cohésion.
enum OutboxMissingFileSweep {

    struct Outcome: Equatable {
        var audioOrphans: Int = 0
        var mediaOrphans: Int = 0
    }

    /// À appeler dans une transaction d'écriture. `decoder` est celui de la
    /// file : le payload d'un `.sendMessage` est un `OfflineQueueItem`.
    static func run(
        _ db: Database,
        decoder: JSONDecoder,
        fileManager: FileManager = .default,
        log: Logger
    ) throws -> Outcome {
        var outcome = Outcome()
        let pendingSends = try OutboxRecord
            .filter(Column("status") == OutboxStatus.pending.rawValue)
            .filter(Column("kind") == OutboxKind.sendMessage.rawValue)
            .fetchAll(db)

        for record in pendingSends {
            guard let item = decodedItem(record, decoder: decoder, log: log) else { continue }
            let verdict = missingFiles(in: item, fileManager: fileManager)
            guard verdict.audioMissing || verdict.mediaMissing else { continue }
            try markExhausted(db, record: record, audioMissing: verdict.audioMissing, log: log)
            if verdict.audioMissing { outcome.audioOrphans += 1 }
            if verdict.mediaMissing { outcome.mediaOrphans += 1 }
        }
        return outcome
    }

    /// Une ligne jamais décodable ne sera jamais marquée `.exhausted` : elle
    /// reste `.pending` indéfiniment et encombre l'outbox. La tracer permet de
    /// la cibler.
    private static func decodedItem(
        _ record: OutboxRecord,
        decoder: JSONDecoder,
        log: Logger
    ) -> OfflineQueueItem? {
        do {
            return try decoder.decode(OfflineQueueItem.self, from: record.payload)
        } catch {
            log.error("bootRecovery: undecodable pending send \(record.id, privacy: .public) left stuck in the outbox: \(error.localizedDescription, privacy: .public)")
            return nil
        }
    }

    /// Les chemins audio hérités (piste unique) ET multi-pistes, plus les
    /// médias visuels, sont tous vérifiés.
    private static func missingFiles(
        in item: OfflineQueueItem,
        fileManager fm: FileManager
    ) -> (audioMissing: Bool, mediaMissing: Bool) {
        let audioPaths = ([item.localAudioPath].compactMap { $0 } + (item.localAudioPaths ?? []))
            .filter { !$0.isEmpty }
        let mediaPaths = (item.localMediaPaths ?? []).filter { !$0.isEmpty }
        return (
            audioMissing: audioPaths.contains { !fm.fileExists(atPath: OfflineQueue.absoluteAudioPath(forStored: $0)) },
            mediaMissing: mediaPaths.contains { !fm.fileExists(atPath: OfflineQueue.absoluteMediaPath(forStored: $0)) }
        )
    }

    private static func markExhausted(
        _ db: Database,
        record: OutboxRecord,
        audioMissing: Bool,
        log: Logger
    ) throws {
        try db.execute(sql: """
            UPDATE outbox
            SET status = ?, lastError = ?, updatedAt = ?
            WHERE id = ?
            """, arguments: [
                OutboxStatus.exhausted.rawValue,
                audioMissing ? "Audio file missing after crash" : "Media file missing after crash",
                Date(),
                record.id
            ])
        log.warning("Pending file missing for OutboxRecord \(record.id, privacy: .public), marked .exhausted")
    }
}
