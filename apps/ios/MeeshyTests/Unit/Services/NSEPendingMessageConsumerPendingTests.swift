import XCTest
@testable import Meeshy

/// #24171 — l'ouverture d'une conversation ne vide le dossier des messages pré-récupérés par la NSE
/// que s'il en contient un pour ELLE : le drain de tout le reste appartient au retour au premier plan.
final class NSEPendingMessageConsumerPendingTests: XCTestCase {

    private func makeDirectory(files: [String]) throws -> URL {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("nse-pending-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        for name in files {
            try Data("{}".utf8).write(to: directory.appendingPathComponent(name))
        }
        addTeardownBlock { try? FileManager.default.removeItem(at: directory) }
        return directory
    }

    func test_hasPending_fileForThisConversation_isTrue() throws {
        let directory = try makeDirectory(files: ["64b000000000000000000001_m1.json"])

        XCTAssertTrue(NSEPendingMessageConsumer.hasPending(for: "64b000000000000000000001", in: directory))
    }

    func test_hasPending_onlyOtherConversations_isFalse() throws {
        let directory = try makeDirectory(files: ["64b000000000000000000002_m1.json", "64b000000000000000000003_m9.json"])

        XCTAssertFalse(NSEPendingMessageConsumer.hasPending(for: "64b000000000000000000001", in: directory))
    }

    func test_hasPending_ignoresFilesThatAreNotPendingMessages() throws {
        let directory = try makeDirectory(files: ["64b000000000000000000001_m1.tmp", "64b000000000000000000001.json"])

        XCTAssertFalse(NSEPendingMessageConsumer.hasPending(for: "64b000000000000000000001", in: directory))
    }

    func test_hasPending_missingDirectory_isFalse() {
        let missing = FileManager.default.temporaryDirectory.appendingPathComponent("absent-\(UUID().uuidString)")

        XCTAssertFalse(NSEPendingMessageConsumer.hasPending(for: "64b000000000000000000001", in: missing))
    }
}
