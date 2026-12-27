import XCTest
import MeeshySDK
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

    // MARK: - Un message supprimé entre son push et la relance (#26403)

    private func pending(_ id: String) throws -> NSEPendingMessageConsumer.DecodedPending {
        let json: [String: Any] = ["id": id, "conversationId": "c1", "senderId": "s1", "content": "Bonjour", "createdAt": "2026-12-24T20:00:00.000Z"]
        let message = try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: JSONSerialization.data(withJSONObject: json))
        return .init(conversationId: "c1", url: URL(fileURLWithPath: "/c1_\(id).json"), message: message)
    }

    func test_sorted_aMessageDeletedMeanwhile_isNotGivenBackToTheCacheNorTheList() throws {
        let staged = [try pending("m1"), try pending("m2")]

        let (alive, dead) = NSEPendingMessageConsumer.sorted(staged, deleted: ["m1"])

        XCTAssertEqual(alive.map(\.message.id), ["m2"])
        XCTAssertEqual(dead.map(\.message.id), ["m1"], "son dépôt s'efface, il ne se relit pas à chaque relance")
    }

    func test_sorted_deletionsUnreadable_givesNothingBackAndKeepsEveryDeposit() throws {
        let (alive, dead) = NSEPendingMessageConsumer.sorted([try pending("m1")], deleted: nil)

        XCTAssertTrue(alive.isEmpty, "sans la liste des suppressions, rien ne se repeint")
        XCTAssertTrue(dead.isEmpty, "les dépôts restent sur le disque pour la prochaine relance")
    }
}
