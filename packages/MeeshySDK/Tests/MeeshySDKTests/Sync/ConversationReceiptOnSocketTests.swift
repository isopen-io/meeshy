import Combine
import GRDB
import XCTest
@testable import MeeshySDK

/// #26650 — un message que la passerelle marque elle-même « remis » en le livrant ne coûte plus d'accusé REST.
/// L'accusé part encore pour un avis système, et devant une passerelle qui n'annonce rien.
final class ConversationReceiptOnSocketTests: XCTestCase {

    private func makeEngine(
        marksDeliveredItself: Bool
    ) async throws -> (engine: ConversationSyncEngine, socket: MockMessageSocket, service: MockConversationService) {
        let db = try DatabaseQueue()
        try AppDatabase.runMigrations(on: db)
        let socket = MockMessageSocket()
        socket.marksDeliveredItself = marksDeliveredItself
        let service = MockConversationService()
        let cache = CacheCoordinator(messageSocket: socket, socialSocket: MockSocialSocket(), db: db)
        try await cache.conversations.save(
            ["c-person", "c-notice"].map { TestFactories.makeConversation(id: $0) }, for: "list")
        let engine = ConversationSyncEngine(
            cache: cache, conversationService: service, messageService: MockMessageService(),
            messageSocket: socket, socialSocket: MockSocialSocket(), api: MockAPIClient(),
            syncDelta: MockSyncDeltaMuet(), markAsReceivedWindow: 0.05, currentUserId: { "u-me" }
        )
        await engine.startSocketRelay()
        return (engine, socket, service)
    }

    private func systemNotice(conversationId: String) throws -> APIMessage {
        let json = """
        {"id":"m-notice","conversationId":"\(conversationId)","senderId":"u-other","content":"avis",
         "messageType":"system","messageSource":"system",
         "createdAt":"2026-12-27T10:00:00Z","updatedAt":"2026-12-27T10:00:00Z"}
        """
        return try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: Data(json.utf8))
    }

    private func waitUntil(timeout: TimeInterval = 3, _ condition: () -> Bool) async -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if condition() { return true }
            try? await Task.sleep(nanoseconds: 10_000_000)
        }
        return condition()
    }

    func test_personMessage_whenTheGatewayMarksIt_sendsNoReceipt_butASystemNoticeDoes() async throws {
        let (engine, socket, service) = try await makeEngine(marksDeliveredItself: true)

        socket.messageReceived.send(TestFactories.makeAPIMessage(id: "m-person", conversationId: "c-person", senderId: "u-other"))
        socket.messageReceived.send(try systemNotice(conversationId: "c-notice"))

        let noticed = await waitUntil { service.markAsReceivedCounts["c-notice"] == 1 }
        await engine.stopSocketRelay()
        XCTAssertTrue(noticed, "un avis système n'est pas marqué par la passerelle")
        XCTAssertNil(service.markAsReceivedCounts["c-person"], "le message, traité avant l'avis, ne devait rien envoyer")
        XCTAssertTrue(SocketDeliveredMessages.shared.contains("m-person"), "son push n'enverra pas d'accusé non plus")
        XCTAssertFalse(SocketDeliveredMessages.shared.contains("m-notice"), "celui de l'avis garde le sien")
    }

    func test_personMessage_whenTheGatewayAnnouncesNothing_stillSendsItsReceipt() async throws {
        let (engine, socket, service) = try await makeEngine(marksDeliveredItself: false)

        socket.messageReceived.send(TestFactories.makeAPIMessage(id: "m-silent-gateway", conversationId: "c-person", senderId: "u-other"))

        let received = await waitUntil { service.markAsReceivedCounts["c-person"] == 1 }
        await engine.stopSocketRelay()
        XCTAssertTrue(received)
        XCTAssertFalse(SocketDeliveredMessages.shared.contains("m-silent-gateway"))
    }
}
