import XCTest
import GRDB
@testable import Meeshy
import MeeshySDK

/// #26650 — ouvrir un fil n'accuse plus la remise que la passerelle a déjà posée en livrant, et l'accuse encore
/// quand elle n'annonce rien ou que la socket n'est pas là.
@MainActor
final class ConversationOpeningReceiptTests: XCTestCase {

    private let conversationId = "000000000000000000026650"
    private let myUserId = "000000000000000000000099"

    private func openThread(marksDeliveredItself: Bool) async throws -> RecordingConversationCommands {
        let authManager = MockAuthManager()
        authManager.simulateLoggedIn(user: MeeshyUser(id: myUserId, username: "me", displayName: "Me"))
        let pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
        let socket = MockMessageSocket()
        socket.marksDeliveredItself = marksDeliveredItself
        let service = MockMessageService()
        service.listResult = .success(JSONStub.decode("""
        {"success":true,"data":[],"pagination":null,"cursorPagination":null,"hasNewer":null}
        """))
        let commands = RecordingConversationCommands()
        let sut = ConversationViewModel(
            conversationId: conversationId,
            authManager: authManager,
            messageService: service,
            conversationService: MockConversationService(),
            reactionService: MockReactionService(),
            reportService: MockReportService(),
            messageSocket: socket,
            dependencies: ConversationDependencies(persistence: MessagePersistenceActor(dbWriter: pool)),
            commands: commands
        )
        await sut.loadMessages()
        return commands
    }

    func test_opening_whenTheGatewayMarksDeliveries_sendsNoReceipt() async throws {
        let commands = try await openThread(marksDeliveredItself: true)

        XCTAssertEqual(commands.markAsReceivedCount, 0)
    }

    func test_opening_whenTheGatewayAnnouncesNothing_sendsTheReceiptOnce() async throws {
        let commands = try await openThread(marksDeliveredItself: false)

        XCTAssertEqual(commands.markAsReceivedCount, 1)
    }
}

/// Les commandes d'une conversation, réduites à ce qu'une ouverture leur demande.
@MainActor
private final class RecordingConversationCommands: ConversationCommandProviding {
    private(set) var markAsReceivedCount = 0

    nonisolated deinit {}

    func markAsReceived() { markAsReceivedCount += 1 }

    func canDeleteForEveryone(_ message: Message) -> Bool { false }
    func consumeViewOnce(messageId: String, serverId: String) async -> Bool { false }
    func consumeReactionToken() -> Bool { false }
    func addReaction(localId: String, remoteId: String, participantId: String, emoji: String) {}
    func removeReaction(localId: String, remoteId: String, participantId: String, emoji: String) {}
    func deleteForMe(_ targets: [ForMeTarget], projection: ForMeProjection) async -> ConversationCommandFailure? { nil }
    func withdrawUnsent(messageId: String) async {}
    func deleteForEveryone(messageId: String, serverId: String) async -> ConversationCommandFailure? { nil }
    func removeForModeration(messageId: String, serverId: String, reason: String) async -> ConversationCommandFailure? { nil }
    func removeSelection(
        _ targets: [SelectionRemovalTarget], reason: String, discardUnsent: (String) async -> Void
    ) async -> ConversationCommandFailure? { nil }
    func removeAttachment(
        messageId: String, attachmentId: String, original: [MeeshyMessageAttachment]
    ) async -> ConversationCommandFailure? { nil }
    func togglePin(
        messageId: String, serverId: String, previous: MessagePinState, currentUserId: String?
    ) async -> ConversationCommandFailure? { nil }
    func editMessage(
        messageId: String, serverId: String, content: String, originalContent: String?,
        originalLanguage: String?, beforeOptimisticWrite: () -> Void
    ) async -> ConversationCommandFailure? { nil }
    func compensate(_ payload: OfflineRetryExhausted, currentUserId: String, serverId: (String) -> String) async {}
}
