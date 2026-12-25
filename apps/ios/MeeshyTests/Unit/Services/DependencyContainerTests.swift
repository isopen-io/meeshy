import XCTest
import GRDB
import MeeshySDK
@testable import Meeshy

@MainActor
final class DependencyContainerTests: XCTestCase {

    /// Regression test for a Swift 6 isolation crash on `GRDB.DatabasePool.reader.1`.
    ///
    /// `DependencyContainer` is `@MainActor`-isolated for its instance state, but
    /// `dbConfig()` MUST stay `nonisolated` so that the closure passed to
    /// `Configuration.prepareDatabase { db in ... }` can be invoked from GRDB's
    /// internal reader queues without tripping `swift_task_checkIsolatedSwift`.
    ///
    /// If someone removes `nonisolated` in the future, this test will crash
    /// inside `Task.detached` when the first reader connection is opened.
    func test_dbConfig_allowsReadsFromNonMainActorContext() async throws {
        let dir = URL(fileURLWithPath: NSTemporaryDirectory())
            .appendingPathComponent("meeshy-tests-\(UUID().uuidString)")
        try FileManager.default.createDirectory(
            at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let dbPath = dir.appendingPathComponent("dbconfig.sqlite").path

        let pool = try DatabasePool(
            path: dbPath,
            configuration: MessageStoreDatabase.configuration()
        )

        let value = try await Task.detached {
            try await pool.read { db in
                try Int.fetchOne(db, sql: "SELECT 1") ?? 0
            }
        }.value

        XCTAssertEqual(value, 1)
    }

    /// Verifies the PRAGMAs declared in `prepareDatabase` are actually applied
    /// to reader connections.
    func test_dbConfig_appliesPragmasToReaderConnections() async throws {
        let dir = URL(fileURLWithPath: NSTemporaryDirectory())
            .appendingPathComponent("meeshy-tests-\(UUID().uuidString)")
        try FileManager.default.createDirectory(
            at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let dbPath = dir.appendingPathComponent("pragmas.sqlite").path

        let pool = try DatabasePool(
            path: dbPath,
            configuration: MessageStoreDatabase.configuration()
        )

        let synchronous = try await pool.read { db -> Int in
            try Int.fetchOne(db, sql: "PRAGMA synchronous") ?? -1
        }
        // PRAGMA synchronous = NORMAL maps to integer 1.
        XCTAssertEqual(synchronous, 1)
    }

    // MARK: - openWithRecovery (P1.5 — no more fatalError on DB init)

    /// Happy path: opening a valid (non-existent) DB path returns a pool
    /// without touching the recovery flow.
    @MainActor
    func test_openWithRecovery_validPath_returnsPoolWithoutRecovery() async throws {
        let dir = URL(fileURLWithPath: NSTemporaryDirectory())
            .appendingPathComponent("meeshy-tests-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        var diagnostics = DatabaseInitDiagnostics()
        let pool = MessageStoreDatabase.openWithRecovery(
            dbPath: dir.appendingPathComponent("ok.sqlite").path,
            config: MessageStoreDatabase.configuration(),
            diagnostics: &diagnostics
        )

        let one = try await pool.read { db in
            try Int.fetchOne(db, sql: "SELECT 1") ?? 0
        }
        XCTAssertEqual(one, 1)
        XCTAssertFalse(diagnostics.recoveryAttempted)
        XCTAssertFalse(diagnostics.fellBackToEphemeralStorage)
        XCTAssertNil(diagnostics.firstAttemptError)
    }

    /// Corrupted SQLite file: the recovery moves it aside, opens a fresh DB
    /// at the canonical path, and surfaces the journey via diagnostics.
    @MainActor
    func test_openWithRecovery_corruptedFile_quarantinesAndRecovers() throws {
        let dir = URL(fileURLWithPath: NSTemporaryDirectory())
            .appendingPathComponent("meeshy-tests-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        let dbPath = dir.appendingPathComponent("corrupt.sqlite").path
        // Junk header — SQLite rejects this with SQLITE_NOTADB / CORRUPT.
        let junk = Data("not a sqlite database at all".utf8)
        try junk.write(to: URL(fileURLWithPath: dbPath))

        var diagnostics = DatabaseInitDiagnostics()
        let pool = MessageStoreDatabase.openWithRecovery(
            dbPath: dbPath,
            config: MessageStoreDatabase.configuration(),
            diagnostics: &diagnostics
        )

        // The pool must be usable (write + read round-trip).
        try pool.write { db in
            try db.execute(sql: "CREATE TABLE probe (id INTEGER PRIMARY KEY, value TEXT)")
            try db.execute(sql: "INSERT INTO probe (value) VALUES ('ok')")
        }
        let value = try pool.read { db in
            try String.fetchOne(db, sql: "SELECT value FROM probe LIMIT 1")
        }
        XCTAssertEqual(value, "ok")

        XCTAssertTrue(diagnostics.recoveryAttempted)
        XCTAssertFalse(diagnostics.fellBackToSecondaryPath)
        XCTAssertFalse(diagnostics.fellBackToEphemeralStorage)
        XCTAssertNotNil(diagnostics.firstAttemptError)
        XCTAssertNotNil(diagnostics.quarantinedFilePath)

        // The corrupt file should now exist under the quarantined path.
        let quarantined = try XCTUnwrap(diagnostics.quarantinedFilePath)
        XCTAssertTrue(FileManager.default.fileExists(atPath: quarantined))
        // And the canonical path should hold a fresh, opened DB.
        XCTAssertTrue(FileManager.default.fileExists(atPath: dbPath))
    }

    /// `quarantineCorruptDatabase` must also clean up sidecar `-wal` /
    /// `-shm` files; otherwise GRDB refuses to create a fresh DB at the
    /// same path because the stale WAL references a now-missing main file.
    @MainActor
    func test_quarantineCorruptDatabase_cleansWALAndSHMSidecars() throws {
        let dir = URL(fileURLWithPath: NSTemporaryDirectory())
            .appendingPathComponent("meeshy-tests-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        let dbPath = dir.appendingPathComponent("withSidecars.sqlite").path
        try Data("junk".utf8).write(to: URL(fileURLWithPath: dbPath))
        try Data("walbytes".utf8).write(to: URL(fileURLWithPath: dbPath + "-wal"))
        try Data("shmbytes".utf8).write(to: URL(fileURLWithPath: dbPath + "-shm"))

        let quarantined = MessageStoreDatabase.quarantineCorruptDatabase(
            at: dbPath,
            clock: { Date(timeIntervalSince1970: 100) }
        )

        XCTAssertEqual(quarantined, "\(dbPath).corrupted.100")
        XCTAssertFalse(FileManager.default.fileExists(atPath: dbPath))
        XCTAssertFalse(FileManager.default.fileExists(atPath: dbPath + "-wal"))
        XCTAssertFalse(FileManager.default.fileExists(atPath: dbPath + "-shm"))
        XCTAssertTrue(FileManager.default.fileExists(atPath: quarantined!))
    }

    /// When the main DB file does not exist, `quarantineCorruptDatabase`
    /// should be a no-op for the move (no file to move) but still purge
    /// any lingering sidecar entries — a callable in a clean state.
    @MainActor
    func test_quarantineCorruptDatabase_handlesMissingMainFileGracefully() throws {
        let dir = URL(fileURLWithPath: NSTemporaryDirectory())
            .appendingPathComponent("meeshy-tests-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        let dbPath = dir.appendingPathComponent("absent.sqlite").path
        // Only a stale WAL is present.
        try Data("walbytes".utf8).write(to: URL(fileURLWithPath: dbPath + "-wal"))

        let quarantined = MessageStoreDatabase.quarantineCorruptDatabase(at: dbPath)

        XCTAssertNil(quarantined)
        XCTAssertFalse(FileManager.default.fileExists(atPath: dbPath + "-wal"))
    }

    /// Regression — crash-loop macOS TestFlight build 1750 (2026-08-11).
    /// Sur iOS-app-on-Mac, un binaire signé SANS l'entitlement app-group
    /// obtient quand même une URL de conteneur (containermanagerd résout le
    /// chemin), mais le sandbox refuse ensuite CHAQUE accès fichier
    /// (SQLITE_AUTH « authorization denied »). Le fichier n'est PAS corrompu :
    /// il ne doit être ni renommé ni supprimé — la quarantaine est réservée à
    /// la corruption. L'ouverture doit basculer sur le chemin de repli.
    @MainActor
    func test_openWithRecovery_unreadablePrimary_fallsBackToFallbackPathWithoutQuarantine() async throws {
        let dir = URL(fileURLWithPath: NSTemporaryDirectory())
            .appendingPathComponent("meeshy-tests-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        let primaryPath = dir.appendingPathComponent("denied.sqlite").path
        let preciousBytes = Data("user data the app must never destroy".utf8)
        try preciousBytes.write(to: URL(fileURLWithPath: primaryPath))
        try FileManager.default.setAttributes(
            [.posixPermissions: 0o000], ofItemAtPath: primaryPath)
        defer {
            try? FileManager.default.setAttributes(
                [.posixPermissions: 0o644], ofItemAtPath: primaryPath)
        }

        let fallbackPath = dir.appendingPathComponent("fallback.sqlite").path

        var diagnostics = DatabaseInitDiagnostics()
        let pool = MessageStoreDatabase.openWithRecovery(
            dbPath: primaryPath,
            fallbackPath: fallbackPath,
            config: MessageStoreDatabase.configuration(),
            diagnostics: &diagnostics
        )

        let one = try await pool.read { db in
            try Int.fetchOne(db, sql: "SELECT 1") ?? 0
        }
        XCTAssertEqual(one, 1)
        XCTAssertTrue(diagnostics.fellBackToSecondaryPath)
        XCTAssertFalse(diagnostics.fellBackToEphemeralStorage)
        XCTAssertNotNil(diagnostics.firstAttemptError)

        // Le repli doit être un vrai fichier au chemin secondaire…
        XCTAssertTrue(FileManager.default.fileExists(atPath: fallbackPath))
        // …et le fichier refusé doit rester INTACT à son chemin d'origine.
        XCTAssertNil(diagnostics.quarantinedFilePath)
        try FileManager.default.setAttributes(
            [.posixPermissions: 0o644], ofItemAtPath: primaryPath)
        XCTAssertEqual(
            try Data(contentsOf: URL(fileURLWithPath: primaryPath)),
            preciousBytes,
            "un fichier inaccessible n'est pas corrompu — il ne doit jamais être quarantainé ni écrasé"
        )
    }

    /// Dernier filet : quand le chemin primaire ET le repli sont inaccessibles,
    /// le container doit livrer un pool utilisable sur un fichier temporaire
    /// éphémère — jamais trapper. L'ancien repli `DatabasePool(":memory:")`
    /// était mort-né : un DatabasePool exige le mode WAL, impossible en
    /// mémoire (« could not activate WAL Mode at path: :memory: »), donc le
    /// « filet » trappait TOUJOURS (preconditionFailure → SIGTRAP au boot).
    @MainActor
    func test_openWithRecovery_allPathsUnavailable_fallsBackToEphemeralPool() async throws {
        let dir = URL(fileURLWithPath: NSTemporaryDirectory())
            .appendingPathComponent("meeshy-tests-\(UUID().uuidString)")
        let lockedDir = dir.appendingPathComponent("locked")
        try FileManager.default.createDirectory(at: lockedDir, withIntermediateDirectories: true)
        try FileManager.default.setAttributes(
            [.posixPermissions: 0o000], ofItemAtPath: lockedDir.path)
        defer {
            try? FileManager.default.setAttributes(
                [.posixPermissions: 0o755], ofItemAtPath: lockedDir.path)
            try? FileManager.default.removeItem(at: dir)
        }

        var diagnostics = DatabaseInitDiagnostics()
        let pool = MessageStoreDatabase.openWithRecovery(
            dbPath: lockedDir.appendingPathComponent("a.sqlite").path,
            fallbackPath: lockedDir.appendingPathComponent("b.sqlite").path,
            config: MessageStoreDatabase.configuration(),
            diagnostics: &diagnostics
        )

        try await pool.write { db in
            try db.execute(sql: "CREATE TABLE probe (id INTEGER PRIMARY KEY, value TEXT)")
            try db.execute(sql: "INSERT INTO probe (value) VALUES ('ephemeral')")
        }
        let value = try await pool.read { db in
            try String.fetchOne(db, sql: "SELECT value FROM probe LIMIT 1")
        }
        XCTAssertEqual(value, "ephemeral")
        XCTAssertTrue(diagnostics.fellBackToSecondaryPath)
        XCTAssertTrue(diagnostics.fellBackToEphemeralStorage)
    }

    // MARK: - databaseDirectory (TestFlight crash 2026-06-12 — nil app-group container)

    /// Nominal path: the shared app-group container hosts `Database/`.
    @MainActor
    func test_databaseDirectory_withGroupContainer_usesSharedDatabaseDirectory() throws {
        let dir = URL(fileURLWithPath: NSTemporaryDirectory())
            .appendingPathComponent("meeshy-tests-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: dir) }

        let resolved = DependencyContainer.databaseDirectory(groupContainer: dir)

        XCTAssertEqual(resolved.path, dir.appendingPathComponent("Database").path)
        var isDir: ObjCBool = false
        XCTAssertTrue(FileManager.default.fileExists(atPath: resolved.path, isDirectory: &isDir))
        XCTAssertTrue(isDir.boolValue)
    }

    /// Regression: distribution-signed builds whose provisioning lost the
    /// `group.me.meeshy.apps` entitlement get `nil` from
    /// `containerURL(forSecurityApplicationGroupIdentifier:)`. The container
    /// must fall back to Application Support instead of trapping — a trap
    /// here is a launch crash-loop (TestFlight build 1125, 2026-06-12).
    @MainActor
    func test_databaseDirectory_withoutGroupContainer_fallsBackToApplicationSupport() {
        let resolved = DependencyContainer.databaseDirectory(groupContainer: nil)

        let appSupport = URL.applicationSupportDirectory
        XCTAssertEqual(resolved.path, appSupport.appendingPathComponent("Database").path)
        XCTAssertTrue(FileManager.default.fileExists(atPath: resolved.path))
    }

    // MARK: - N1 — busy_timeout on the shared message store

    /// The App Group message store is written by TWO processes (app +
    /// notification service extension), each holding its own `DatabasePool`.
    /// GRDB's default `busyMode` is `.immediateError`: a cross-pool write
    /// collision surfaces as `SQLITE_BUSY` instead of waiting, which the NSE
    /// swallows silently — the pre-persisted bubble is simply lost.
    /// `dbConfig()` must therefore configure a busy timeout so a concurrent
    /// writer WAITS for the lock instead of failing.
    func test_dbConfig_busyTimeout_absorbsConcurrentCrossPoolWriter() async throws {
        let dir = URL(fileURLWithPath: NSTemporaryDirectory())
            .appendingPathComponent("meeshy-tests-\(UUID().uuidString)")
        try FileManager.default.createDirectory(
            at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let dbPath = dir.appendingPathComponent("busy.sqlite").path

        let appPool = try DatabasePool(
            path: dbPath, configuration: MessageStoreDatabase.configuration())
        let nsePool = try DatabasePool(
            path: dbPath, configuration: MessageStoreDatabase.configuration())

        try await appPool.write { db in
            try db.execute(sql: "CREATE TABLE IF NOT EXISTS t (id INTEGER PRIMARY KEY, v TEXT)")
        }

        // Writer A grabs the write lock and holds it for 500 ms — long enough
        // for writer B to collide, far shorter than the 5 s busy timeout.
        let holdingWriter = Task.detached {
            try appPool.writeWithoutTransaction { db in
                try db.execute(sql: "BEGIN IMMEDIATE")
                Thread.sleep(forTimeInterval: 0.5)
                try db.execute(sql: "INSERT INTO t (v) VALUES ('a')")
                try db.execute(sql: "COMMIT")
            }
        }

        // Give writer A time to acquire the lock before B attempts its write.
        try await Task.sleep(nanoseconds: 100_000_000)

        // Without a busy timeout this throws SQLITE_BUSY. With
        // `busyMode: .timeout(5)` it waits for A's commit and succeeds.
        try await nsePool.write { db in
            try db.execute(sql: "INSERT INTO t (v) VALUES ('b')")
        }

        _ = try await holdingWriter.value

        let count = try await appPool.read { db in
            try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM t") ?? 0
        }
        XCTAssertEqual(count, 2, "Both writers must have landed their row")
    }

    // MARK: - N2 — explicit file protection on the shared message store

    /// The NSE is woken while the device is LOCKED. The main app carries the
    /// `default-data-protection = NSFileProtectionComplete` entitlement, so a
    /// database file (re)created by the app would inherit `.complete` and the
    /// NSE could neither open nor write it until the next unlock. The path
    /// resolver must therefore pin `.completeUntilFirstUserAuthentication` on
    /// the Database directory AND on the sqlite file + WAL/SHM sidecars,
    /// mirroring `AppDatabase.resolveDatabaseURL`.
    func test_accountStore_appliesCompleteUntilFirstUserAuthenticationProtection() throws {
        let dir = URL(fileURLWithPath: NSTemporaryDirectory())
            .appendingPathComponent("meeshy-tests-\(UUID().uuidString)")
        try FileManager.default.createDirectory(
            at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        // #8656 — une base PAR COMPTE : chacune reçoit la protection au moment
        // où elle s'ouvre, la NSE devant pouvoir y écrire appareil verrouillé.
        let dbDir = DependencyContainer.databaseDirectory(groupContainer: dir)
        let key = try XCTUnwrap(MessageStoreAccountKey(userId: "alice", serverOrigin: "https://gate.meeshy.me"))
        let session = MessageStoreSession.open(key: key, directory: dbDir)
        try session.database.pool.write { db in try db.execute(sql: "CREATE TABLE IF NOT EXISTS t (id INTEGER)") }
        DependencyContainer.applyMessageStoreFileProtection(directoryPath: dbDir.path, databasePath: session.path)

        var checkedPaths = [dbDir.path]
        checkedPaths += ["", "-wal", "-shm"]
            .map { session.path + $0 }
            .filter { FileManager.default.fileExists(atPath: $0) }
        XCTAssertEqual(session.path, dbDir.appendingPathComponent(key.databaseFileName).path)
        for path in checkedPaths {
            let attributes = try FileManager.default.attributesOfItem(atPath: path)
            guard let protection = attributes[.protectionKey] as? FileProtectionType else {
                throw XCTSkip("File protection attributes are not recorded on this platform")
            }
            XCTAssertEqual(
                protection,
                .completeUntilFirstUserAuthentication,
                "\(path) must stay writable for the NSE while the device is locked"
            )
        }
    }
}

/// startup-03 — décision pure du toast de perte + séquencement du hook.
/// NE JAMAIS tester ce hook en flippant `AuthManager.shared.isAuthenticated`
/// depuis MeeshyTests : `DependencyContainer.shared` est le singleton RÉEL
/// branché sur la base App Group de la session de la phase 3.
extension DependencyContainerTests {

    func test_shouldSurfaceOutboxLossToast_invalidatedWithPendingRows_returnsTrue() {
        XCTAssertTrue(DependencyContainer.shouldSurfaceOutboxLossToast(sessionWasInvalidated: true, pendingCount: 3))
    }

    func test_shouldSurfaceOutboxLossToast_voluntaryLogoutWithPendingRows_returnsFalse() {
        XCTAssertFalse(DependencyContainer.shouldSurfaceOutboxLossToast(sessionWasInvalidated: false, pendingCount: 3),
                       "un logout volontaire ne signale rien — la perte est assumée (contrat E9/Q3)")
    }

    func test_shouldSurfaceOutboxLossToast_invalidatedWithNoPendingRows_returnsFalse() {
        XCTAssertFalse(DependencyContainer.shouldSurfaceOutboxLossToast(sessionWasInvalidated: true, pendingCount: 0))
    }

    func test_wireOutboxLogoutHook_countsPendingBeforePurging() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()  // Services
            .deletingLastPathComponent()  // Unit
            .deletingLastPathComponent()  // MeeshyTests
            .deletingLastPathComponent()  // ios
            .appendingPathComponent("Meeshy/Core/DependencyContainer.swift")
        let source = try String(contentsOf: url, encoding: .utf8)
        guard let start = source.range(of: "private func wireOutboxLogoutHook()"),
              let end = source.range(of: "\n    // MARK:", range: start.upperBound..<source.endIndex) else {
            XCTFail("Could not locate wireOutboxLogoutHook body")
            return
        }
        let body = String(source[start.upperBound..<end.lowerBound])
        guard let countPos = body.range(of: "pendingOutboxCount()"),
              let purgePos = body.range(of: "clearAllMessagesForLogout()") else {
            XCTFail("wireOutboxLogoutHook must read pendingOutboxCount() and call clearAllMessagesForLogout() — one of them is missing")
            return
        }
        XCTAssertTrue(
            countPos.lowerBound < purgePos.lowerBound,
            "le compte des lignes en attente doit être lu AVANT la purge — après, il vaut toujours 0 et le toast ne part jamais"
        )
    }

    /// stores-05 volet 1 (le fix lui-même = grdb-01, lot 0) — verrou de
    /// non-régression : feed.clearAllForLogout() doit vivre dans SON PROPRE
    /// do/catch, jamais imbriqué dans celui de clearAllMessagesForLogout() —
    /// sinon un échec de la purge messages empêcherait silencieusement la
    /// purge feed (posts FRIENDS/ONLY de l'utilisateur précédent visibles
    /// sous le compte suivant). Source-guard volontaire : jamais de flip
    /// d'AuthManager.shared dans MeeshyTests (le singleton porte la base App
    /// Group réelle de la session connectée de la phase 3).
    func test_wireOutboxLogoutHook_feedPurgeIsIndependentOfMessagePurgeFailure() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()  // Services
            .deletingLastPathComponent()  // Unit
            .deletingLastPathComponent()  // MeeshyTests
            .deletingLastPathComponent()  // ios
            .appendingPathComponent("Meeshy/Core/DependencyContainer.swift")
        let source = try String(contentsOf: url, encoding: .utf8)
        guard let start = source.range(of: "private func wireOutboxLogoutHook()"),
              let end = source.range(of: "\n    // MARK:", range: start.upperBound..<source.endIndex) else {
            XCTFail("Could not locate wireOutboxLogoutHook body")
            return
        }
        let body = String(source[start.upperBound..<end.lowerBound])
        guard let messagePurge = body.range(of: "clearAllMessagesForLogout()"),
              let feedPurge = body.range(of: "feed.clearAllForLogout()") else {
            XCTFail("wireOutboxLogoutHook must call both clearAllMessagesForLogout() and feed.clearAllForLogout() — one of them is missing")
            return
        }
        XCTAssertTrue(
            messagePurge.lowerBound < feedPurge.lowerBound,
            "l'ordre attendu est purge messages puis purge feed"
        )
        let between = String(body[messagePurge.upperBound..<feedPurge.lowerBound])
        XCTAssertTrue(
            between.contains("} catch"),
            "le do/catch de la purge messages doit se FERMER avant feed.clearAllForLogout() — les deux purges doivent être indépendantes"
        )
    }
    // MARK: - Relais temps réel → table canonique (#7960, #7969)

    private func realtimeRecord(id: String, conversationId: String = "c-closed",
                                storyReplyToId: String? = nil, replyToJson: Data? = nil) -> MessageRecord {
        MessageRecord(
            localId: id, serverId: id,
            conversationId: conversationId, senderId: "participant-bob",
            content: "le code est 4271", originalLanguage: "fr",
            messageType: "text", messageSource: "user", contentType: "text",
            state: .sent, retryCount: 0, lastError: nil,
            isEncrypted: false, encryptionMode: nil, encryptedPayload: nil,
            replyToId: nil, storyReplyToId: storyReplyToId,
            forwardedFromId: nil, forwardedFromConversationId: nil,
            replyToJson: replyToJson, forwardedFromJson: nil,
            expiresAt: nil, effectFlags: 0,
            maxViewOnceCount: nil, viewOnceCount: 0,
            isEdited: false, editedAt: nil, deletedAt: nil,
            pinnedAt: nil, pinnedBy: nil,
            senderName: "Bob", senderUsername: "bob",
            senderColor: nil, senderAvatarURL: nil,
            deliveredCount: 0, readCount: 0,
            deliveredToAllAt: nil, readByAllAt: nil,
            createdAt: Date(timeIntervalSince1970: 1_000), sentAt: nil,
            deliveredAt: nil, readAt: nil, updatedAt: Date(),
            attachmentsJson: nil,
            reactionsJson: nil,
            reactionCount: 0, currentUserReactionsJson: nil,
            mentionedUsersJson: nil,
            cachedBubbleWidth: nil, cachedBubbleHeight: nil,
            cachedLastLineWidth: nil, cachedLineCount: nil,
            cachedTimestampInline: nil,
            layoutVersion: 0, layoutMaxWidth: nil, changeVersion: 0
        )
    }

    private func realtimeStore() throws -> (MessagePersistenceActor, DatabaseQueue) {
        let queue = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: queue)
        return (MessagePersistenceActor(dbWriter: queue), queue)
    }

    /// #7960 — `message:expired` reçu conversation FERMÉE : le contenu échu
    /// ne reste pas lisible hors ligne dans GRDB.
    func test_persist_expired_emptiesTheMessageInTheCanonicalTable() async throws {
        let (persistence, queue) = try realtimeStore()
        var flame = realtimeRecord(id: "m-exp")
        flame.effectFlags = MessageEffectFlags.ephemeral.rawValue
        try await persistence.insertOptimistic(flame)

        await DependencyContainer.persist(.expired(messageId: "m-exp", expiredAt: Date()), into: persistence)

        let row = try await queue.read { db in try MessageRecord.filter(Column("localId") == "m-exp").fetchOne(db) }
        XCTAssertNil(row?.content)
        XCTAssertNotNil(row?.deletedAt)
    }

    /// #26334 — au bout de sa durée de vie, le message quitte la base sans trace ; sa réponse reste, sans citation.
    func test_persist_expired_withoutAFlame_removesTheRow_andOnlyTheQuoteOfItsReply() async throws {
        let (persistence, queue) = try realtimeStore()
        for record in [realtimeRecord(id: "m-fin"), try reply(to: "m-fin")] { try await persistence.insertOptimistic(record) }

        await DependencyContainer.persist(.expired(messageId: "m-fin", expiredAt: Date()), into: persistence)

        let rows = try await queue.read { db in try MessageRecord.fetchAll(db) }
        XCTAssertEqual(rows.map(\.localId), ["m-reply"])
        XCTAssertEqual(rows.first?.content, "le code est 4271")
        XCTAssertNil(rows.first?.replyToJson)
    }

    func test_persist_edited_withItsQuoteWithdrawn_removesTheQuote() async throws {
        let (persistence, queue) = try realtimeStore()
        try await persistence.insertOptimistic(try reply(to: "m-fin"))

        await DependencyContainer.persist(
            .edited(messageId: "m-reply", content: "corrigé", editedAt: Date(), quote: .withdrawn), into: persistence)

        let row = try await queue.read { db in try MessageRecord.filter(Column("localId") == "m-reply").fetchOne(db) }
        XCTAssertEqual(row?.content, "corrigé")
        XCTAssertNil(row?.replyToJson)
        XCTAssertEqual(row?.replyToId, "m-fin")
    }

    private func reply(to quoted: String) throws -> MessageRecord {
        let quote = ReplyReference(messageId: quoted, authorName: "Bob", previewText: "le code est 4271")
        var reply = realtimeRecord(id: "m-reply", replyToJson: try JSONEncoder().encode(quote))
        reply.replyToId = quoted
        return reply
    }

    /// Une bulle d'appel réécrite repart pour une durée : ce que le serveur en dit fait foi, `nil` compris.
    func test_persist_callNoticeUpdated_takesTheLifetimeItIsServedWith() async throws {
        let (persistence, queue) = try realtimeStore()
        var call = realtimeRecord(id: "m-call")
        call.messageSource = "system"
        call.lifetimeSeconds = 3_600
        call.lifetimeEndsAt = Date(timeIntervalSince1970: 1_798_000_000)
        try await persistence.insertOptimistic(call)

        for lifetime in [ServedMessageLifetime(seconds: 60, endsAt: nil), nil] {
            await DependencyContainer.persist(
                .callNoticeUpdated(messageId: "m-call", content: "Appel · 04:32", callSummaryJson: nil, lifetime: lifetime,
                                   serverUpdatedAt: Date().addingTimeInterval(lifetime == nil ? 120 : 60)),
                into: persistence)

            let row = try await queue.read { db in try MessageRecord.filter(Column("localId") == "m-call").fetchOne(db) }
            XCTAssertEqual(row?.lifetimeSeconds, lifetime?.seconds)
            XCTAssertNil(row?.lifetimeEndsAt)
        }
    }

    /// #8633 — la ligne d'arrivées complétée par le serveur (`isEdited: false`)
    /// change de contenu sans se graver « modifiée ».
    func test_persist_editedNotMarkingEdited_updatesContentWithoutTheFlag() async throws {
        let (persistence, queue) = try realtimeStore()
        try await persistence.insertOptimistic(realtimeRecord(id: "m-arrivals"))

        await DependencyContainer.persist(
            .edited(messageId: "m-arrivals", content: "Tom et Aïcha", editedAt: Date(), marksEdited: false),
            into: persistence)

        let row = try await queue.read { db in try MessageRecord.filter(Column("localId") == "m-arrivals").fetchOne(db) }
        XCTAssertEqual(row?.content, "Tom et Aïcha")
        XCTAssertEqual(row?.isEdited, false)
    }

    func test_persist_editedMarkingEdited_setsTheFlag() async throws {
        let (persistence, queue) = try realtimeStore()
        try await persistence.insertOptimistic(realtimeRecord(id: "m-edit"))

        await DependencyContainer.persist(
            .edited(messageId: "m-edit", content: "corrigé", editedAt: Date(), marksEdited: true),
            into: persistence)

        let row = try await queue.read { db in try MessageRecord.filter(Column("localId") == "m-edit").fetchOne(db) }
        XCTAssertEqual(row?.content, "corrigé")
        XCTAssertEqual(row?.isEdited, true)
    }

    /// #7969 — la story citée retirée : la citation gravée devient « Story
    /// indisponible », conversation ouverte (le fil observe GRDB) ou fermée.
    func test_persist_citedPostWithdrawn_rendersTheStoryCitationUnavailable() async throws {
        let (persistence, queue) = try realtimeStore()
        let quote = ReplyReference(messageId: "post-1", authorName: "", previewText: "Plage",
                                   isStoryReply: true, storyThumbnailUrl: "https://cdn/t.jpg")
        try await persistence.insertOptimistic(realtimeRecord(
            id: "m-reply", storyReplyToId: "post-1", replyToJson: try JSONEncoder().encode(quote)))

        await DependencyContainer.persist(
            .citedPostWithdrawn(postId: "post-1", conversationId: "c-closed", deletedAt: Date()), into: persistence)

        let blob = try await queue.read { db in
            try MessageRecord.filter(Column("localId") == "m-reply").fetchOne(db)?.replyToJson
        }
        let sealed = try XCTUnwrap(blob.map { try JSONDecoder().decode(ReplyReference.self, from: $0) })
        XCTAssertTrue(sealed.isUnavailableStory)
    }

    /// #9307 — un pair renommé : ses bulles, fil OUVERT (le fil observe GRDB)
    /// comme fil fermé, servent le nouveau nom à la réouverture, sans réseau.
    func test_persist_senderRepainted_renamesThePeerBubblesInTheCanonicalTable() async throws {
        let (persistence, queue) = try realtimeStore()
        try await persistence.insertOptimistic(realtimeRecord(id: "m-bob"))
        let json = #"{"userId":"participant-bob","changes":{"displayName":"Bobby","firstName":null,"lastName":null,"username":"bobby","avatar":"https://cdn/new.png"}}"#
        let event = try JSONDecoder().decode(UserUpdatedEvent.self, from: Data(json.utf8))

        await DependencyContainer.persist(.senderRepainted(event), into: persistence)

        let row = try await queue.read { db in try MessageRecord.filter(Column("localId") == "m-bob").fetchOne(db) }
        XCTAssertEqual(row?.senderName, "Bobby")
        XCTAssertEqual(row?.senderUsername, "bobby")
        XCTAssertEqual(row?.senderAvatarURL, "https://cdn/new.png")
    }
}
