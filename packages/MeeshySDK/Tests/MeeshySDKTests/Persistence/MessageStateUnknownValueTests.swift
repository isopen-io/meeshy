import XCTest
import GRDB
@testable import MeeshySDK

/// #25049 — une ligne `messages` dont la colonne `state` porte une valeur que
/// CE build ne connaît pas ne doit pas rendre le fil de sa conversation
/// illisible.
///
/// La valeur gravée par ces témoins n'a **jamais été livrée par aucune
/// version** : c'est ce qui distingue une PROPRIÉTÉ d'une liste récitée. Un
/// témoin qui graverait un cas retiré hier passerait au vert le jour où
/// quelqu'un le remet.
final class MessageStateUnknownValueTests: XCTestCase {

    private var actor: MessagePersistenceActor!
    private var dbQueue: DatabaseQueue!

    private static let neverShipped = "teleported"

    override func setUp() async throws {
        dbQueue = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: dbQueue)
        actor = MessagePersistenceActor(dbWriter: dbQueue)
    }

    private func graveUnknownState(localId: String, conversationId: String) async throws {
        try await actor.insertOptimistic(
            MessageRecordFactory.make(localId: localId, conversationId: conversationId)
        )
        try await dbQueue.write { db in
            try db.execute(
                sql: "UPDATE messages SET state = ? WHERE localId = ?",
                arguments: [Self.neverShipped, localId]
            )
        }
    }

    // MARK: - La lecture du fil survit

    func test_messagesFor_rowCarryingAStateNoVersionEverShipped_staysReadable() async throws {
        try await graveUnknownState(localId: "m_future", conversationId: "conv_future")

        let fetched = try actor.messages(for: "conv_future", limit: 10)

        XCTAssertEqual(fetched.count, 1, "le fil entier ne disparaît pas pour une valeur d'état inconnue")
        XCTAssertEqual(fetched[0].localId, "m_future")
    }

    func test_messagesFor_oneUnknownRowDoesNotHideItsNeighbours() async throws {
        try await graveUnknownState(localId: "m_future", conversationId: "conv_mixed")
        try await actor.insertOptimistic(
            MessageRecordFactory.make(localId: "m_known", conversationId: "conv_mixed")
        )

        let fetched = try actor.messages(for: "conv_mixed", limit: 10)

        XCTAssertEqual(Set(fetched.map(\.localId)), ["m_future", "m_known"],
                       "une seule ligne illisible emportait tout le fil avec elle")
    }

    // MARK: - Ce qu'elle rend

    func test_unknownState_readsAsSent_neitherOptimisticNorFailed() async throws {
        try await graveUnknownState(localId: "m_future", conversationId: "conv_future")

        let row = try XCTUnwrap(try actor.messages(for: "conv_future", limit: 10).first)

        XCTAssertEqual(row.state, .sent,
                       "un état inconnu se lit en état NEUTRE : ni fileur d'attente, ni erreur affichée")
    }

    // MARK: - Ce qu'elle ne touche pas

    func test_readingAnUnknownState_leavesTheRawValueOnDisk() async throws {
        try await graveUnknownState(localId: "m_future", conversationId: "conv_future")
        _ = try actor.messages(for: "conv_future", limit: 10)

        let onDisk = try await dbQueue.read { db in
            try String.fetchOne(db, sql: "SELECT state FROM messages WHERE localId = 'm_future'")
        }

        XCTAssertEqual(onDisk, Self.neverShipped,
                       "la lecture ne réécrit pas la valeur : réinstaller le build qui la connaît la retrouve")
    }

    // MARK: - Non-vacuité : les états connus traversent le disque inchangés

    func test_everyKnownState_roundTripsThroughTheDatabase() async throws {
        for state in MessageState.allCases {
            let localId = "m_\(state.rawValue)"
            try await actor.insertOptimistic(
                MessageRecordFactory.make(localId: localId, conversationId: "conv_roundtrip")
            )
            try await dbQueue.write { db in
                try db.execute(sql: "UPDATE messages SET state = ? WHERE localId = ?",
                               arguments: [state.rawValue, localId])
            }
            let row = try XCTUnwrap(
                try actor.messages(for: "conv_roundtrip", limit: 100).first { $0.localId == localId }
            )
            XCTAssertEqual(row.state, state, "\(state.rawValue) doit se relire tel quel")
        }
    }
}
