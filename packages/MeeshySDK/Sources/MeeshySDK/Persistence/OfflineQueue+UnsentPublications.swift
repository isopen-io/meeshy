import Foundation
import GRDB
import os

/// **Une publication que le serveur n'a pas encore confirmée** (#13415) — lue
/// depuis sa ligne `.createPost`, pour la liste « Publications non envoyées ».
public struct UnsentPublication: Sendable, Equatable, Identifiable {
    public enum State: Sendable, Equatable {
        /// Elle partira seule au prochain passage de la file.
        case waiting
        /// Elle est en train de partir.
        case sending
        /// Elle ne repartira que sur un geste de l'auteur.
        case failed
    }

    public var id: String { draft.clientMutationId }
    public let draft: RecoveredOfflinePost
    public let state: State
    public let lastError: String?

    public init(draft: RecoveredOfflinePost, state: State, lastError: String?) {
        self.draft = draft
        self.state = state
        self.lastError = lastError
    }
}

/// Ce que la file tient à un instant donné (#26958).
public struct UnsentPublicationsSnapshot: Sendable, Equatable {
    public let publications: [UnsentPublication]
    /// Y compris une ligne marquée « annulée » encore en vol, ou illisible :
    /// aucune des deux n'est affichée, mais son envoi n'est pas terminé.
    public let queuedIds: Set<String>

    public init(publications: [UnsentPublication], queuedIds: Set<String>) {
        self.publications = publications
        self.queuedIds = queuedIds
    }

    /// `nil` quand la file n'a pas pu être lue : « rien en attente » et « je ne
    /// sais pas » ne se confondent pas, car l'appelant efface la sauvegarde
    /// d'une publication qui a quitté la file.
    static func read(from pool: (any DatabaseWriter)?) async -> UnsentPublicationsSnapshot? {
        guard let pool else { return nil }
        do {
            return try await pool.read { db in
                UnsentPublicationsSnapshot(
                    publications: try UnsentPublication.fetchAll(db),
                    queuedIds: try UnsentPublication.fetchQueuedIds(db)
                )
            }
        } catch {
            MeeshyLog.logger(.offlinequeue, subsystem: .legacySDK)
                .error("unsentPublications read failed: \(error.localizedDescription, privacy: .public)")
            return nil
        }
    }
}

extension OfflineQueue {

    /// Toutes les publications encore sur l'appareil, plus récentes d'abord,
    /// quel que soit leur âge — y compris celles dont le média a disparu
    /// (`localMediaURLs` ne porte que ce qui existe encore).
    public func unsentPublications() async -> [UnsentPublication] {
        await unsentPublicationsSnapshot()?.publications ?? []
    }

    public func unsentPublicationsSnapshot() async -> UnsentPublicationsSnapshot? {
        await UnsentPublicationsSnapshot.read(from: outboxPool)
    }
}

extension UnsentPublication {
    static func fetchQueuedIds(_ db: Database) throws -> Set<String> {
        let rowIds = try String.fetchAll(
            db, sql: "SELECT id FROM outbox WHERE kind = ?", arguments: [OutboxKind.createPost.rawValue])
        return Set(rowIds.map { $0.hasPrefix("ofqm_") ? String($0.dropFirst("ofqm_".count)) : $0 })
    }

    static func fetchAll(_ db: Database) throws -> [UnsentPublication] {
        try OutboxRecord
            .filter(Column("kind") == OutboxKind.createPost.rawValue)
            .filter(Column("cancelRequestedAt") == nil)
            .order(Column("createdAt").desc)
            .fetchAll(db)
            .compactMap { record in
                RecoveredOfflinePost(record: record).map {
                    UnsentPublication(
                        draft: $0,
                        state: State(record.status, isDispatching: OutboxInflightDispatches.shared.isDispatching(record.id)),
                        lastError: record.lastError
                    )
                }
            }
    }
}

extension UnsentPublication.State {
    /// #13824 — `.inflight` ne vaut « en cours » que si un envoi de CE
    /// processus le porte. Sinon la ligne est orpheline (issue non écrite par
    /// une base suspendue, application tuée) : elle se dit en échec, et
    /// « Réessayer » la rend à la file au lieu d'une attente sans fin.
    init(_ status: OutboxStatus, isDispatching: Bool) {
        switch status {
        case .pending: self = .waiting
        case .inflight: self = isDispatching ? .sending : .failed
        case .failed, .exhausted: self = .failed
        }
    }
}

extension RecoveredOfflinePost {
    /// Le brouillon que porte une ligne `.createPost` — `nil` si elle ne se décode pas.
    init?(record: OutboxRecord) {
        guard let payload = try? JSONDecoder().decode(CreatePostPayload.self, from: record.payload) else {
            return nil
        }
        let urls: [URL] = (payload.localMediaPaths ?? []).compactMap { stored in
            let path = OfflineQueue.absoluteMediaPath(forStored: stored)
            return FileManager.default.fileExists(atPath: path) ? URL(fileURLWithPath: path) : nil
        }
        self.init(
            clientMutationId: payload.clientMutationId,
            content: payload.content,
            visibility: payload.visibility,
            originalLanguage: payload.originalLanguage,
            type: (payload.type ?? "POST").uppercased(),
            moodEmoji: payload.moodEmoji,
            audioUrl: payload.audioUrl,
            audioDuration: payload.audioDuration,
            visibilityUserIds: payload.visibilityUserIds,
            localMediaURLs: urls,
            createdAt: record.createdAt
        )
    }
}

/// Les dossiers `Documents/pending-media/<cmid>` (#13415).
public enum PendingMediaDirectories {
    /// **Le balayage des dossiers d'attente VIDES** (#13415) : un dossier
    /// `pending-media/<cmid>` dont les fichiers sont partis (publication
    /// confirmée, retirée) disparaît. Un FICHIER n'est jamais effacé ici : il
    /// peut appartenir à une publication d'un autre compte de l'appareil, et il
    /// ne quitte le disque qu'au succès ou par le geste de son auteur.
    /// Un dossier vide depuis moins d'une heure est laissé : une mise en file
    /// peut être en train d'y copier ses fichiers.
    public static func sweepEmptyDirectories(olderThan age: TimeInterval = 3600, now: Date = Date()) {
        let root = OfflineQueue.absoluteMediaPath(forStored: OfflineQueue.pendingMediaDirectoryName)
        guard let entries = try? FileManager.default.contentsOfDirectory(atPath: root) else { return }
        for entry in entries {
            let path = (root as NSString).appendingPathComponent(entry)
            var isDirectory: ObjCBool = false
            guard FileManager.default.fileExists(atPath: path, isDirectory: &isDirectory), isDirectory.boolValue,
                  let contents = try? FileManager.default.contentsOfDirectory(atPath: path), contents.isEmpty,
                  let modified = (try? FileManager.default.attributesOfItem(atPath: path))?[.modificationDate] as? Date,
                  now.timeIntervalSince(modified) >= age else { continue }
            FileManager.default.removeItemLogging(atPath: path, context: "dossier d'attente vide")
        }
    }
}
