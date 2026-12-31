import XCTest
@testable import Meeshy

/// **Le verrou PIN d'une conversation se lit en UNE fois, au fichier miroir**
/// (#12655, audit adversarial de #12856).
///
/// L'extension lisait la clé `UserDefaults` du groupe d'apps, puis, faute de
/// clé, ouvrait le plist du domaine pour savoir s'il était lisible. Deux
/// lectures : un déverrouillage entre les deux rendait « ouverte » une
/// conversation sous PIN. Et le plist d'une app en `NSFileProtectionComplete`
/// pouvait se fermer dès l'écran verrouillé, scellant toutes les bannières.
/// Le fichier miroir porte son signal et sa donnée dans la même lecture.
final class NSELockedConversationMirrorTests: XCTestCase {

    private struct Unreadable: Error {}

    private func temporaryDirectory() throws -> URL {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: directory) }
        return directory
    }

    private func lock(
        _ conversationId: String? = "c1",
        file: NSELockMirrorRead,
        shared: NSELockMirrorRead = .absent,
        sharedKey: [String]? = nil,
        snapshot: Bool = false
    ) -> NSEConversationLock {
        NSELockedConversationMirror.conversationLock(
            conversationId: conversationId,
            readFile: { file },
            readSharedFile: { shared },
            readSharedKey: { sharedKey },
            snapshotDeclaresLock: { _ in snapshot }
        )
    }

    // MARK: - La lecture du fichier

    func test_readFile_aWrittenMirror_isTheFullSet() throws {
        let url = try XCTUnwrap(NSELockedConversationMirror.fileURL(inContainer: try temporaryDirectory(), account: "alice"))

        XCTAssertTrue(NSELockedConversationMirror.mirror(["b", "a"], toFile: url))

        XCTAssertEqual(NSELockedConversationMirror.readFile(at: url), .ids(["a", "b"]))
    }

    func test_readFile_anEmptySet_isAKnowledge_notAnAbsence() throws {
        let url = try XCTUnwrap(NSELockedConversationMirror.fileURL(inContainer: try temporaryDirectory(), account: "alice"))

        NSELockedConversationMirror.mirror([], toFile: url)

        XCTAssertEqual(NSELockedConversationMirror.readFile(at: url), .ids([]))
    }

    /// Aucune version de l'app ne l'a écrit : c'est la transition, pas un savoir.
    func test_readFile_aFileNeverWritten_isAbsent() throws {
        let url = try XCTUnwrap(NSELockedConversationMirror.fileURL(inContainer: try temporaryDirectory(), account: "alice"))

        XCTAssertEqual(NSELockedConversationMirror.readFile(at: url), .absent)
    }

    /// Avant le premier déverrouillage, le fichier existe mais ne s'ouvre pas.
    func test_readFile_aFileThatDoesNotOpen_isUnreadable() {
        let url = URL(fileURLWithPath: "/mirror.json")

        XCTAssertEqual(NSELockedConversationMirror.readFile(at: url) { _ in
            throw CocoaError(.fileReadNoPermission)
        }, .unreadable)
        XCTAssertEqual(NSELockedConversationMirror.readFile(at: url) { _ in
            throw NSError(domain: NSPOSIXErrorDomain, code: Int(EPERM))
        }, .unreadable)
        XCTAssertEqual(NSELockedConversationMirror.readFile(at: url) { _ in throw Unreadable() }, .unreadable)
    }

    func test_readFile_onlyTheNoSuchFileErrors_meanAbsent() {
        let url = URL(fileURLWithPath: "/mirror.json")

        XCTAssertEqual(NSELockedConversationMirror.readFile(at: url) { _ in
            throw CocoaError(.fileReadNoSuchFile)
        }, .absent)
        XCTAssertEqual(NSELockedConversationMirror.readFile(at: url) { _ in
            throw NSError(domain: NSPOSIXErrorDomain, code: Int(ENOENT))
        }, .absent)
    }

    func test_readFile_aDamagedFile_orNoContainer_isUnreadable() {
        let url = URL(fileURLWithPath: "/mirror.json")

        XCTAssertEqual(NSELockedConversationMirror.readFile(at: url) { _ in Data("pas du json".utf8) }, .unreadable)
        XCTAssertEqual(NSELockedConversationMirror.readFile(at: url) { _ in Data("{}".utf8) }, .unreadable)
        XCTAssertEqual(NSELockedConversationMirror.readFile(at: nil), .unreadable)
    }

    // MARK: - L'écriture

    func test_mirror_aFailedFileWrite_isSaid() {
        XCTAssertFalse(NSELockedConversationMirror.mirror(["c1"], toFile: URL(fileURLWithPath: "/mirror.json")) { _, _ in
            throw Unreadable()
        })
        XCTAssertFalse(NSELockedConversationMirror.mirror(["c1"], toFile: nil))
    }

    // MARK: - Un fichier par compte (#20764)

    func test_fileURL_eachAccountHasItsOwn_andNoneNamesItsAccount() throws {
        let container = try temporaryDirectory()
        let alice = try XCTUnwrap(NSELockedConversationMirror.fileURL(inContainer: container, account: "alice"))
        let bob = try XCTUnwrap(NSELockedConversationMirror.fileURL(inContainer: container, account: "bob"))
        let shared = try XCTUnwrap(NSELockedConversationMirror.sharedFileURL(inContainer: container))

        XCTAssertEqual(Set([alice, bob, shared]).count, 3)
        XCTAssertFalse(alice.lastPathComponent.contains("alice"))

        NSELockedConversationMirror.mirror(["c1"], toFile: alice)
        XCTAssertEqual(NSELockedConversationMirror.readFile(at: bob), .absent)
        XCTAssertEqual(NSELockedConversationMirror.readFile(at: shared), .absent)
    }

    /// Le compte visé a son fichier : ce que les versions antérieures ont laissé en commun ne parle plus pour lui.
    /// Un push qui ne nomme pas son compte : ce qu'un seul compte protège reste caché.
    func test_readEveryFile_isWhatAnyAccountProtects() throws {
        let container = FileManager.default.temporaryDirectory.appendingPathComponent("every-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: container, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: container) }
        XCTAssertEqual(NSELockedConversationMirror.readEveryFile(inContainer: container), .absent)

        for (account, ids) in [("alice", Set(["c1"])), ("bob", Set(["c2"]))] {
            NSELockedConversationMirror.mirror(ids, toFile: NSELockedConversationMirror.fileURL(inContainer: container, account: account))
        }
        try Data("[]".utf8).write(to: container.appendingPathComponent("autre.json"))
        XCTAssertEqual(NSELockedConversationMirror.readEveryFile(inContainer: container), .ids(["c1", "c2"]))

        try Data("abîmé".utf8).write(to: XCTUnwrap(NSELockedConversationMirror.fileURL(inContainer: container, account: "carol")))
        XCTAssertEqual(NSELockedConversationMirror.readEveryFile(inContainer: container), .unreadable)
        XCTAssertEqual(NSELockedConversationMirror.readEveryFile(inContainer: nil), .unreadable)
    }

    func test_conversationLock_anAccountWithItsOwnFile_ignoresTheSharedOnes() {
        XCTAssertEqual(lock(file: .ids([]), shared: .ids(["c1"]), sharedKey: ["c1"]), .open)
        XCTAssertEqual(lock(file: .ids(["c1"]), shared: .ids([]), sharedKey: []), .locked)
        XCTAssertEqual(lock(file: .unreadable, shared: .ids([]), sharedKey: []), .unknown)
    }

    /// Mise à jour, app pas encore rouverte : le compte n'a pas de fichier, les verrous communs sont les siens.
    func test_conversationLock_anAccountWithoutItsFile_readsTheSharedOnes() {
        XCTAssertEqual(lock(file: .absent, shared: .ids(["c1"])), .locked)
        XCTAssertEqual(lock(file: .absent, shared: .ids(["autre"])), .open)
        XCTAssertEqual(lock(file: .absent, shared: .ids([]), sharedKey: ["c1"]), .locked)
        XCTAssertEqual(lock(file: .absent, shared: .unreadable), .unknown)
        XCTAssertEqual(lock(file: .absent, shared: .unreadable, sharedKey: []), .unknown, "une clé vide n'ouvre pas un fichier illisible")
        XCTAssertEqual(lock(file: .absent, shared: .unreadable, sharedKey: ["c1"]), .locked)
    }

    /// Le fichier doit rester lisible écran verrouillé après le premier
    /// déverrouillage : l'app est en `NSFileProtectionComplete` par défaut, et
    /// un fichier de classe A se fermerait à chaque verrouillage de l'écran.
    /// Garde de SOURCE : le simulateur n'applique pas la protection des données.
    func test_theDefaultWriter_pinsTheProtectionClassUntilFirstUnlock() throws {
        let source = try String(
            contentsOf: URL(fileURLWithPath: #filePath)
                .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
                .deletingLastPathComponent()
                .appendingPathComponent("MeeshyNotificationExtension/NSELockedConversationMirror.swift"),
            encoding: .utf8
        )
        let writer = try XCTUnwrap(source.range(of: "static func writeProtectedUntilFirstUnlock"))
        let body = source[writer.upperBound...].prefix(240)

        XCTAssertTrue(body.contains(".completeFileProtectionUntilFirstUserAuthentication"))
        XCTAssertTrue(body.contains(".atomic"), "l'extension ne lit jamais un fichier à moitié écrit")
    }

    // MARK: - La composition

    func test_conversationLock_theFileDecides() {
        XCTAssertEqual(lock(file: .ids(["c1"])), .locked)
        XCTAssertEqual(lock(file: .ids([])), .open)
        XCTAssertEqual(lock(file: .ids(["autre"])), .open)
        XCTAssertEqual(lock(file: .unreadable), .unknown, "un fichier qui ne s'ouvre pas ne dit pas « ouverte »")
        XCTAssertEqual(lock(nil, file: .unreadable), .noConversation)
        XCTAssertEqual(lock("", file: .ids(["c1"])), .noConversation)
    }

    /// Le cliché AJOUTE un verrou ; il n'en retire aucun.
    func test_conversationLock_theSnapshot_canOnlyAddALock() {
        XCTAssertEqual(lock(file: .ids([]), snapshot: true), .locked)
        XCTAssertEqual(lock(file: .unreadable, snapshot: true), .locked)
        XCTAssertEqual(lock(file: .ids(["c1"]), snapshot: false), .locked)
    }

    // MARK: - La transition (#9223) : une version antérieure n'écrit que la clé

    func test_conversationLock_aFileNeverWritten_fallsBackToTheSharedKey() {
        XCTAssertEqual(lock(file: .absent, sharedKey: []), .open, "l'ancienne version a écrit « aucun verrou »")
        XCTAssertEqual(lock(file: .absent, sharedKey: ["c1"]), .locked)
        XCTAssertEqual(lock(file: .absent, sharedKey: ["autre"]), .open)
        XCTAssertEqual(lock(file: .absent, sharedKey: nil), .unknown, "ni fichier ni clé : l'extension ne sait pas")
        XCTAssertEqual(lock(file: .absent, sharedKey: nil, snapshot: true), .locked)
    }

    // MARK: - Aucune lecture ne peut courir contre une autre

    /// Le fichier se lit EN PREMIER : son verdict ne dépend d'aucune lecture
    /// postérieure.
    func test_conversationLock_readsTheFileFirst() {
        var reads: [String] = []

        _ = NSELockedConversationMirror.conversationLock(
            conversationId: "c1",
            readFile: { reads.append("file"); return .ids([]) },
            readSharedFile: { reads.append("shared file"); return .absent },
            readSharedKey: { reads.append("shared key"); return nil },
            snapshotDeclaresLock: { _ in reads.append("snapshot"); return false }
        )

        XCTAssertEqual(reads, ["file", "snapshot"], "un compte qui a son fichier n'ouvre pas les anciens")
    }

    /// Un appareil qui passe son PREMIER déverrouillage pendant que
    /// l'extension compose : quelle que soit la lecture que le déverrouillage
    /// précède, une conversation sous PIN n'est jamais rendue « ouverte ».
    /// Le cache `CFPreferences` d'un processus réutilisé peut encore servir le
    /// domaine VIDE d'avant le déverrouillage : la clé reste alors `nil`.
    func test_conversationLock_anUnlockDuringTheReads_neverOpensALockedConversation() {
        for hasItsOwnFile in [true, false] {
            for unlockAfterReads in 0...4 {
                for sharedCacheIsStale in [false, true] {
                    let device = Device(hasItsOwnFile: hasItsOwnFile, unlockAfterReads: unlockAfterReads, sharedCacheIsStale: sharedCacheIsStale)

                    let result = NSELockedConversationMirror.conversationLock(
                        conversationId: "coffre",
                        readFile: { device.readFile() },
                        readSharedFile: { device.readSharedFile() },
                        readSharedKey: { device.readSharedKey() },
                        snapshotDeclaresLock: { _ in device.readSnapshot() }
                    )

                    XCTAssertNotEqual(result, .open, "son fichier : \(hasItsOwnFile), déverrouillé après \(unlockAfterReads) lecture(s), cache périmé : \(sharedCacheIsStale)")
                }
            }
        }
    }

    /// Le téléphone de `coffre`, verrouillé par PIN, qui passe son premier
    /// déverrouillage après `unlockAfterReads` lectures.
    private final class Device {
        private let unlockAfterReads: Int
        private let sharedCacheIsStale: Bool
        private let hasItsOwnFile: Bool
        private var reads = 0

        init(hasItsOwnFile: Bool, unlockAfterReads: Int, sharedCacheIsStale: Bool) {
            self.hasItsOwnFile = hasItsOwnFile
            self.unlockAfterReads = unlockAfterReads
            self.sharedCacheIsStale = sharedCacheIsStale
        }

        private func read() -> Bool {
            defer { reads += 1 }
            return reads >= unlockAfterReads
        }

        /// L'absence d'un fichier se lit même appareil verrouillé.
        func readFile() -> NSELockMirrorRead {
            let unlocked = read()
            guard hasItsOwnFile else { return .absent }
            return unlocked ? .ids(["coffre"]) : .unreadable
        }

        func readSharedFile() -> NSELockMirrorRead { read() ? .ids(["coffre"]) : .unreadable }

        func readSharedKey() -> [String]? {
            let unlocked = read()
            return unlocked && !sharedCacheIsStale ? ["coffre"] : nil
        }

        func readSnapshot() -> Bool { read() }
    }
}
