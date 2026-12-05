import XCTest
import GRDB
@testable import MeeshySDK

/// UN SONDAGE RESTE UN SONDAGE EN TRAVERSANT GRDB (#12640, #22014).
///
/// Le fil affiché vient de `MessageRecord.toMessage`, jamais d'`APIMessage` :
/// la colonne `messageType` gardait `poll`, la projection le rabattait sur
/// `.text`. Le témoin suit la chaîne produit — charge `message:new`, acteur de
/// persistance, projection.
final class PollMessagePersistenceTests: XCTestCase {

    private var dbQueue: DatabaseQueue!
    private var actor: MessagePersistenceActor!

    private static let conversationId = "6ab16c0b67c87be0efa9a50e"
    private static let messageId = "6ab37099918d1dc34001a94d"
    private static let reader = "6a9e11d7c2b84f0193ac55e2"

    override func setUp() async throws {
        dbQueue = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: dbQueue)
        actor = MessagePersistenceActor(dbWriter: dbQueue)
    }

    override func tearDown() async throws {
        actor = nil
        dbQueue = nil
    }

    private func served(messageType: String) throws -> APIMessage {
        let json = """
        {"id":"\(Self.messageId)","conversationId":"\(Self.conversationId)","senderId":"6a9e11d7c2b84f0193ac55e1",
         "content":"Où dîner ?","messageType":"\(messageType)","messageSource":"user",
         "isEncrypted":false,
         "createdAt":"2026-10-20T11:00:00.000Z","updatedAt":"2026-10-20T11:00:00.000Z"}
        """
        return try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: Data(json.utf8))
    }

    private func persistedRow() throws -> MessageRecord {
        try XCTUnwrap(try actor.messages(for: Self.conversationId, limit: 10).first, "la ligne doit exister en base")
    }

    func test_toMessage_pollArrivedBySocket_isAPollWithItsIdsAfterPersistence() async throws {
        try await actor.upsertFromAPIMessages([try served(messageType: "poll")])

        let row = try persistedRow()
        let message = row.toMessage(currentUserId: Self.reader)

        XCTAssertEqual(row.messageType, "poll")
        XCTAssertEqual(message.messageType, .poll)
        XCTAssertEqual(message.id, Self.messageId)
        XCTAssertEqual(message.conversationId, Self.conversationId)
        XCTAssertEqual(message.content, "Où dîner ?")
    }

    func test_toMessage_plainTextAfterPersistence_isNotAPoll() async throws {
        try await actor.upsertFromAPIMessages([try served(messageType: "text")])

        XCTAssertEqual(try persistedRow().toMessage(currentUserId: Self.reader).messageType, .text)
    }
}
