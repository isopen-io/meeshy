import XCTest
import GRDB
@testable import MeeshySDK

/// #24409 — une annonce d'accès retiré (`conversation:obsoleted`,
/// `conversation:join-error`, 403 REST) n'est signée par personne. Modèle de
/// menace : serveur compromis qui l'annonce pour faire détruire la copie locale
/// d'une conversation chiffrée de bout en bout. Une conversation en clair, que
/// la passerelle sait resservir, s'oublie comme avant.
final class RevokedAccessLocalCopyTests: XCTestCase {
    private let sealedConversation = "6ab16c0b67c87be0efa9a51e"
    private let clearConversation = "6ab16c0b67c87be0efa9a51f"

    private func makeActor(
        remembered: ServedSignalAdmission.ConversationSeals? = nil
    ) throws -> (actor: MessagePersistenceActor, queue: DatabaseQueue) {
        let queue = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: queue)
        return (MessagePersistenceActor(dbWriter: queue, currentUserId: "u-me", conversationSeals: remembered), queue)
    }

    private func row(
        _ id: String, conversationId: String, isEncrypted: Bool, mode: String?, content: String = "bonjour"
    ) -> MessageRecord {
        var record = MessageRecordFactory.make(
            localId: id, conversationId: conversationId, senderId: "u-peer", content: content, state: .sent
        )
        record.serverId = id
        record.isEncrypted = isEncrypted
        record.encryptionMode = mode
        return record
    }

    private func sealedRow(_ id: String, conversationId: String) -> MessageRecord {
        row(id, conversationId: conversationId, isEncrypted: true, mode: E2EEWire.mode, content: E2EEWire.contentPlaceholder)
    }

    private func seed(_ records: [MessageRecord], in queue: DatabaseQueue) async throws {
        try await queue.write { db in
            for record in records { try record.insert(db) }
        }
    }

    private func heldIds(_ conversationId: String, in queue: DatabaseQueue) async throws -> [String] {
        try await queue.read { db in
            try String.fetchAll(
                db, sql: "SELECT localId FROM messages WHERE conversationId = ? ORDER BY localId", arguments: [conversationId]
            )
        }
    }

    func test_relinquish_conversationAvecUneLigneE2ee_neSupprimeAucuneLigne() async throws {
        let (actor, queue) = try makeActor()
        try await seed([
            sealedRow("m-1", conversationId: sealedConversation),
            row("m-0", conversationId: sealedConversation, isEncrypted: false, mode: nil)
        ], in: queue)

        let outcome = try await RevokedAccessStore(persistence: actor).relinquish(conversationId: sealedConversation)

        XCTAssertEqual(outcome, .keptSealed)
        let held = try await heldIds(sealedConversation, in: queue)
        XCTAssertEqual(held, ["m-0", "m-1"])
    }

    func test_relinquish_conversationAppriseParLaMemoireDuCompte_gardeMemeSesLignesEnClair() async throws {
        let sealed = sealedConversation
        let (actor, queue) = try makeActor(remembered: { $0 == sealed })
        try await seed([row("m-0", conversationId: sealedConversation, isEncrypted: false, mode: nil)], in: queue)

        let outcome = try await RevokedAccessStore(persistence: actor).relinquish(conversationId: sealedConversation)

        XCTAssertEqual(outcome, .keptSealed)
        let held = try await heldIds(sealedConversation, in: queue)
        XCTAssertEqual(held, ["m-0"])
    }

    func test_relinquish_ligneScelleeServieSansSonMode_garde() async throws {
        let (actor, queue) = try makeActor()
        try await seed([
            row("m-1", conversationId: sealedConversation, isEncrypted: true, mode: nil, content: E2EEWire.contentPlaceholder)
        ], in: queue)

        let outcome = try await RevokedAccessStore(persistence: actor).relinquish(conversationId: sealedConversation)

        XCTAssertEqual(outcome, .keptSealed)
        let held = try await heldIds(sealedConversation, in: queue)
        XCTAssertEqual(held, ["m-1"])
    }

    func test_relinquish_ligneAuModeInconnu_garde() async throws {
        let (actor, queue) = try makeActor()
        try await seed([row("m-1", conversationId: sealedConversation, isEncrypted: false, mode: "mls")], in: queue)

        let outcome = try await RevokedAccessStore(persistence: actor).relinquish(conversationId: sealedConversation)

        XCTAssertEqual(outcome, .keptSealed)
    }

    func test_relinquish_conversationEnClair_oublieSesLignesEtLeursEnfants() async throws {
        let (actor, queue) = try makeActor()
        try await seed([
            row("m-1", conversationId: clearConversation, isEncrypted: false, mode: nil),
            row("m-2", conversationId: clearConversation, isEncrypted: true, mode: "server")
        ], in: queue)

        let outcome = try await RevokedAccessStore(persistence: actor).relinquish(conversationId: clearConversation)

        XCTAssertEqual(outcome, .forgotten)
        let held = try await heldIds(clearConversation, in: queue)
        XCTAssertEqual(held, [])
    }

    func test_relinquish_conversationEnClair_neToucheNiLaVoisineChiffreeNiSonRegime() async throws {
        let (actor, queue) = try makeActor()
        try await seed([
            row("m-1", conversationId: clearConversation, isEncrypted: false, mode: nil),
            sealedRow("m-2", conversationId: sealedConversation)
        ], in: queue)

        _ = try await RevokedAccessStore(persistence: actor).relinquish(conversationId: clearConversation)

        let held = try await heldIds(sealedConversation, in: queue)
        XCTAssertEqual(held, ["m-2"])
    }

    func test_relinquish_conversationEnClair_previentLesObservateursDuFil() async throws {
        let (actor, queue) = try makeActor()
        try await seed([row("m-1", conversationId: clearConversation, isEncrypted: false, mode: nil)], in: queue)
        let clear = clearConversation
        let refreshed = expectation(description: "le fil est prévenu")
        refreshed.assertForOverFulfill = false
        let observer = NotificationCenter.default.addObserver(
            forName: .messageStoreShouldRefresh, object: nil, queue: .main
        ) { notification in
            guard (notification.userInfo?["conversationId"] as? String) == clear else { return }
            refreshed.fulfill()
        }
        defer { NotificationCenter.default.removeObserver(observer) }

        try await RevokedAccessStore(persistence: actor).relinquish(conversationId: clearConversation)

        await fulfillment(of: [refreshed], timeout: 1.0)
    }

    func test_deleteAll_gesteSansCondition_supprimeToujoursUneConversationChiffree() async throws {
        let (actor, queue) = try makeActor()
        try await seed([sealedRow("m-1", conversationId: sealedConversation)], in: queue)

        try await actor.deleteAll(conversationId: sealedConversation)

        let held = try await heldIds(sealedConversation, in: queue)
        XCTAssertEqual(held, [])
    }
}
