import Foundation
import GRDB
import os

private let convStateOutboxLog = MeeshyLog.logger(.conversationStateOutbox, subsystem: .legacySDK)

// MARK: - Public types

/// One queued mutation waiting for dispatch (or retry).
///
/// Persisted in SQLite so the queue survives app kill. Schema-versioned
/// so a row written by a newer build than the one currently running is
/// dropped at boot instead of crashing the outbox loader.
public struct OutboxTask: Sendable, Hashable {
    public let id: UUID
    public let convId: String
    public let mutation: UserStateMutation
    public let createdAt: Date
    public var attempts: Int
    public var nextRetryAt: Date?
    public let schemaVersion: Int

    /// Coalescing key derived from the mutation. Two tasks with the same
    /// (convId, key) collapse — the new one replaces the old in
    /// `enqueue`. `deleteForUser` / `leave` produce unique keys per call
    /// so they never coalesce.
    public var coalescingKey: String { mutation.coalescingKey }

    public static let currentSchemaVersion: Int = 1

    public init(
        id: UUID = UUID(),
        convId: String,
        mutation: UserStateMutation,
        createdAt: Date = Date(),
        attempts: Int = 0,
        nextRetryAt: Date? = nil,
        schemaVersion: Int = OutboxTask.currentSchemaVersion
    ) {
        self.id = id
        self.convId = convId
        self.mutation = mutation
        self.createdAt = createdAt
        self.attempts = attempts
        self.nextRetryAt = nextRetryAt
        self.schemaVersion = schemaVersion
    }
}

/// Tags returned by `flush` to tell the outbox whether to keep, retry,
/// or drop the task after dispatch.
public enum OutboxDispatchOutcome: Sendable {
    /// Server acknowledged — drop the task.
    case completed
    /// Permanent failure (4xx). Drop the task; the caller is expected to
    /// roll back the optimistic state upstream.
    case failedPermanent(reason: String)
    /// Transient failure (network, 5xx). Keep the task, bump attempts,
    /// schedule a retry.
    case failedTransient(reason: String)
}

// MARK: - Outbox actor

/// Append-and-flush queue for `UserStateMutation`s waiting on the
/// network. Persisted in SQLite (GRDB) under the SDK documents
/// directory so the queue survives app kill.
///
/// Concurrency model: an `actor`, so all mutating accesses serialize.
/// The persisted backing is a `DatabaseQueue` (write-serial too).
///
/// Local-only mutations (`UserStateMutation.isLocalOnly == true`) are
/// silently rejected by `enqueue` — they should be applied directly to
/// the Store without ever touching the network.
public actor ConversationStateOutbox {
    public static let shared = ConversationStateOutbox()

    private let storage: DatabaseQueue?
    private var db: DatabaseQueue {
        get throws {
            guard let storage else { throw DatabaseStorageUnavailable() }
            return storage
        }
    }
    private var pending: [UUID: OutboxTask] = [:]
    private var indexByCoalescingKey: [CoalescingKey: UUID] = [:]
    private let now: @Sendable () -> Date
    private let retryPolicy: RetryPolicy

    private struct CoalescingKey: Hashable {
        let convId: String
        let key: String
    }

    // MARK: Init

    private init() {
        let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        self.init(dbPath: dir.appendingPathComponent("meeshy_conversation_outbox.db").path)
    }

    /// Test-only init that allows injecting a path and a clock.
    public init(dbPath: String, clock: @escaping @Sendable () -> Date = { Date() }, retryPolicy: RetryPolicy = .stateSync) {
        self.init(storage: ResilientDatabaseQueue.open(path: dbPath), clock: clock, retryPolicy: retryPolicy)
    }

    init(storage opened: OpenedDatabaseQueue, clock: @escaping @Sendable () -> Date = { Date() }, retryPolicy: RetryPolicy = .stateSync) {
        let queue = Self.prepare(opened)
        self.storage = queue
        self.now = clock
        self.retryPolicy = retryPolicy
        let snapshot = Self.hydrateFromDisk(db: queue)
        self.pending = snapshot.pending
        self.indexByCoalescingKey = snapshot.index
    }

    private static func prepare(_ opened: OpenedDatabaseQueue) -> DatabaseQueue? {
        switch opened {
        case .persistent:
            break
        case .memoryFallback(_, let diskError):
            convStateOutboxLog.error("On-disk state outbox unavailable, falling back to memory (pending mutations lost on relaunch): \(diskError, privacy: .public)")
        case .unavailable(let diskError, let memoryError):
            convStateOutboxLog.fault("State outbox has no storage at all, mutations stay in memory only: disk=\(diskError, privacy: .public) memory=\(memoryError, privacy: .public)")
        }
        guard let queue = opened.queue else { return nil }
        do {
            try Self.createSchema(in: queue)
        } catch {
            convStateOutboxLog.fault("State outbox schema creation failed — every subsequent query will fail: \(error.localizedDescription, privacy: .public)")
        }
        return queue
    }

    private static func createSchema(in db: DatabaseQueue) throws {
        try db.write { db in
            try db.create(table: "conversation_outbox_tasks", ifNotExists: true) { t in
                t.column("id", .text).primaryKey()
                t.column("conv_id", .text).notNull().indexed()
                t.column("mutation_json", .text).notNull()
                t.column("created_at", .double).notNull()
                t.column("attempts", .integer).notNull().defaults(to: 0)
                t.column("next_retry_at", .double)
                t.column("schema_version", .integer).notNull()
                t.column("coalescing_key", .text).notNull()
            }
            // Raw SQL for indices — avoids version-dependent GRDB API
            // (`db.create(index:on:columns:)` signature shifted across
            // GRDB 6 / 7) and is supported on every SQLite build.
            try db.execute(sql: """
                CREATE INDEX IF NOT EXISTS idx_outbox_conv_coalescing
                  ON conversation_outbox_tasks (conv_id, coalescing_key)
                """)
            try db.execute(sql: """
                CREATE INDEX IF NOT EXISTS idx_outbox_retry
                  ON conversation_outbox_tasks (next_retry_at)
                """)
        }
    }

    /// Synchronous hydration called from `init`. Loading inline (rather
    /// than from a detached `Task`) avoids a race where the hydrator's
    /// suspension on `await db.read` released the actor, let subsequent
    /// `enqueue` calls mutate `pending` + DB, then the hydrator resumed
    /// with the stale snapshot and stomped over the live state.
    private static func hydrateFromDisk(
        db: DatabaseQueue?
    ) -> (pending: [UUID: OutboxTask], index: [CoalescingKey: UUID]) {
        guard let db else { return (pending: [:], index: [:]) }
        let rows: [Row]
        do {
            rows = try db.read { db in
                try Row.fetchAll(db, sql: "SELECT * FROM conversation_outbox_tasks")
            }
        } catch {
            // Aucune mutation restaurée : l'UI optimiste sera réconciliée au
            // prochain refresh de liste, mais les actions en attente sont perdues.
            convStateOutboxLog.error("State outbox hydration failed, pending mutations not restored: \(error.localizedDescription, privacy: .public)")
            rows = []
        }

        var pending: [UUID: OutboxTask] = [:]
        var index: [CoalescingKey: UUID] = [:]

        for row in rows {
            guard let task = decodeRow(row) else {
                // Schema mismatch (newer build wrote this row) or corrupt
                // JSON — drop it; the upstream optimistic UI will need to
                // be reconciled on the next list refresh.
                if let idStr: String = row["id"], let uuid = UUID(uuidString: idStr) {
                    do {
                        _ = try db.write { db in
                            try db.execute(
                                sql: "DELETE FROM conversation_outbox_tasks WHERE id = ?",
                                arguments: [uuid.uuidString]
                            )
                        }
                    } catch {
                        // La ligne illisible reste en base et sera re-rejetée
                        // à chaque démarrage.
                        convStateOutboxLog.error("Undecodable row \(uuid.uuidString, privacy: .public) could not be purged, it will be re-read every boot: \(error.localizedDescription, privacy: .public)")
                    }
                }
                continue
            }
            pending[task.id] = task
            index[CoalescingKey(convId: task.convId, key: task.coalescingKey)] = task.id
        }

        return (pending, index)
    }

    // MARK: - Public API

    /// Enqueue a mutation. Local-only mutations are silently rejected.
    /// Returns the task that ended up persisted (either the new one, or
    /// an overwritten existing one with the same coalescing key).
    @discardableResult
    public func enqueue(_ mutation: UserStateMutation, for convId: String) -> OutboxTask? {
        if mutation.isLocalOnly { return nil }

        let key = CoalescingKey(convId: convId, key: mutation.coalescingKey)

        if let existingId = indexByCoalescingKey[key], let existing = pending[existingId] {
            // Overwrite: same field already pending → replace mutation,
            // reset retry state (caller intent supersedes prior). UUID
            // is preserved; the flush loop guards against stale outcomes
            // on a coalesced task by comparing the dispatched mutation
            // against the post-dispatch pending state.
            let replaced = OutboxTask(
                id: existing.id,
                convId: convId,
                mutation: mutation,
                createdAt: existing.createdAt,
                attempts: 0,
                nextRetryAt: nil,
                schemaVersion: existing.schemaVersion
            )
            pending[existing.id] = replaced
            upsertRow(replaced)
            return replaced
        }

        let task = OutboxTask(convId: convId, mutation: mutation, createdAt: now())
        pending[task.id] = task
        indexByCoalescingKey[key] = task.id
        upsertRow(task)
        return task
    }

    /// Count of pending tasks for a conversation (drives the UI's
    /// "pending sync" affordance on the row).
    public func pendingCount(for convId: String) -> Int {
        pending.values.reduce(0) { $0 + ($1.convId == convId ? 1 : 0) }
    }

    public func allPending() -> [OutboxTask] {
        Array(pending.values).sorted { $0.createdAt < $1.createdAt }
    }

    /// outbox-03 — purge de logout (miroir de `EngagementOutbox.purgeAll`).
    /// Sans elle, les rows réhydratées au boot suivant sont flushées
    /// `force: true` sous le token du compte suivant — y compris les
    /// mutations destructives `.leave`/`.deleteForUser`.
    public func purgeAll() {
        pending.removeAll()
        indexByCoalescingKey.removeAll()
        do {
            try db.write { db in
                try db.execute(sql: "DELETE FROM conversation_outbox_tasks")
            }
        } catch {
            convStateOutboxLog.error("purgeAll failed, conversation outbox rows retained: \(error.localizedDescription, privacy: .public)")
        }
    }

    /// Cette écriture est encore en file, telle quelle : ni envoyée par un `flush`, ni remplacée par un geste plus récent.
    func holds(_ task: OutboxTask) -> Bool {
        pending[task.id]?.mutation == task.mutation
    }

    /// - Parameter sent: ce qui vient de partir. Une ligne remplacée entre-temps porte un geste plus récent, et reste.
    public func markCompleted(_ id: UUID, sent: UserStateMutation? = nil) {
        guard let task = pending[id], sent == nil || task.mutation == sent else { return }
        pending.removeValue(forKey: id)
        indexByCoalescingKey.removeValue(forKey: CoalescingKey(convId: task.convId, key: task.coalescingKey))
        deleteRow(id: id)
    }

    public func markFailedPermanent(_ id: UUID, reason: String, sent: UserStateMutation? = nil) {
        // Permanent failure: same as completed from a queue-state
        // perspective. The upstream Store handles the user-visible
        // rollback before calling this.
        markCompleted(id, sent: sent)
    }

    public func markFailedTransient(_ id: UUID, reason: String) {
        guard var task = pending[id] else { return }
        task.attempts += 1
        task.nextRetryAt = now().addingTimeInterval(retryPolicy.delay(afterFailure: task.attempts))
        pending[id] = task
        upsertRow(task)
    }

    /// Dispatch all tasks that are ready (`nextRetryAt == nil` or
    /// `<= now()`), in FIFO order, via the provided closure. The closure
    /// returns the outcome; the outbox applies it (drop / bump retry).
    ///
    /// Pass `force: true` to bypass the backoff gate and dispatch ALL
    /// pending tasks immediately — use this for explicit reconnect flushes
    /// where network availability is confirmed and backoff is no longer
    /// appropriate.
    ///
    /// Concurrency: tasks are dispatched sequentially. A future
    /// optimization could parallelize across distinct conversations,
    /// but the current scale (a handful of pending writes) does not
    /// justify the complexity.
    public func flush(
        force: Bool = false,
        via dispatch: @Sendable (OutboxTask) async -> OutboxDispatchOutcome
    ) async {
        let nowDate = now()
        let ready = pending.values
            .filter { task in
                if force { return true }
                guard let retry = task.nextRetryAt else { return true }
                return retry <= nowDate
            }
            .sorted { $0.createdAt < $1.createdAt }

        for task in ready {
            // The task could have been mutated by a concurrent enqueue
            // call between selection and dispatch; re-read.
            guard let current = pending[task.id] else { continue }
            let outcome = await dispatch(current)

            // Concurrency guard: if the task was overwritten while we
            // were on the network (same UUID, new mutation — coalescing
            // case), the dispatch outcome reflects the OLD mutation but
            // the queue now holds the NEW one. Keep the new task for the
            // next flush and discard the obsolete outcome.
            guard let postDispatch = pending[current.id],
                  postDispatch.mutation == current.mutation else {
                continue
            }

            switch outcome {
            case .completed:
                markCompleted(current.id)
            case .failedPermanent(let reason):
                markFailedPermanent(current.id, reason: reason)
            case .failedTransient(let reason):
                markFailedTransient(current.id, reason: reason)
            }
        }
    }

    // MARK: - Persistence helpers

    private func upsertRow(_ task: OutboxTask) {
        guard let json = encodeMutation(task.mutation) else { return }
        do {
            try db.write { db in
                try db.execute(
                    sql: """
                    INSERT OR REPLACE INTO conversation_outbox_tasks
                      (id, conv_id, mutation_json, created_at, attempts, next_retry_at, schema_version, coalescing_key)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    arguments: [
                        task.id.uuidString,
                        task.convId,
                        json,
                        task.createdAt.timeIntervalSince1970,
                        task.attempts,
                        task.nextRetryAt?.timeIntervalSince1970,
                        task.schemaVersion,
                        task.coalescingKey,
                    ]
                )
            }
        } catch {
            // La mutation reste optimiste en mémoire mais n'est pas durable :
            // un kill de l'app la perd sans qu'elle ait atteint le serveur.
            convStateOutboxLog.error("Task \(task.id.uuidString, privacy: .public) not persisted, it will not survive a relaunch: \(error.localizedDescription, privacy: .public)")
        }
    }

    private func deleteRow(id: UUID) {
        do {
            try db.write { db in
                try db.execute(
                    sql: "DELETE FROM conversation_outbox_tasks WHERE id = ?",
                    arguments: [id.uuidString]
                )
            }
        } catch {
            // La tâche est terminée en mémoire mais persiste sur disque : elle
            // sera rejouée au prochain démarrage.
            convStateOutboxLog.error("Completed task \(id.uuidString, privacy: .public) not deleted, it will replay on next boot: \(error.localizedDescription, privacy: .public)")
        }
    }

    private func encodeMutation(_ mutation: UserStateMutation) -> String? {
        let encoder = MeeshyCoders.encoder(.persistence)
        do {
            let data = try encoder.encode(mutation)
            guard let str = String(data: data, encoding: .utf8) else {
                convStateOutboxLog.error("Encoded mutation is not valid UTF-8, task dropped")
                return nil
            }
            return str
        } catch {
            // La mutation ne sera jamais persistée ni rejouée.
            convStateOutboxLog.error("Mutation encode failed, task dropped: \(error.localizedDescription, privacy: .public)")
            return nil
        }
    }

    private static func decodeRow(_ row: Row) -> OutboxTask? {
        guard let idStr: String = row["id"], let id = UUID(uuidString: idStr),
              let convId: String = row["conv_id"],
              let mutationJSON: String = row["mutation_json"],
              let createdAtRaw: Double = row["created_at"],
              let attempts: Int = row["attempts"],
              let schemaVersion: Int = row["schema_version"]
        else { return nil }

        // Forward-incompatible row written by a newer build.
        if schemaVersion > OutboxTask.currentSchemaVersion {
            return nil
        }

        let decoder = MeeshyCoders.decoder(.persistence)
        guard let data = mutationJSON.data(using: .utf8),
              let mutation = decoder.decodeOrLog(UserStateMutation.self, from: data,
                                                 field: "conversation state mutation",
                                                 logger: convStateOutboxLog)
        else { return nil }

        let nextRetryRaw: Double? = row["next_retry_at"]
        return OutboxTask(
            id: id,
            convId: convId,
            mutation: mutation,
            createdAt: Date(timeIntervalSince1970: createdAtRaw),
            attempts: attempts,
            nextRetryAt: nextRetryRaw.map { Date(timeIntervalSince1970: $0) },
            schemaVersion: schemaVersion
        )
    }
}
