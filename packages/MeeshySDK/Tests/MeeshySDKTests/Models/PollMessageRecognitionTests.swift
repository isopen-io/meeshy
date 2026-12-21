import XCTest
@testable import MeeshySDK

/// UN SONDAGE SE RECONNAÎT DANS LE MESSAGE SERVI À L'APP (#12640, #22014).
///
/// La passerelle type `poll` le message d'un sondage (#12638) ; la question
/// voyage dans `content`. Tant que la projection le rabattait sur `.text`, rien
/// ne le distinguait d'un texte : ni le fil, ni « Voir les résultats ».
final class PollMessageRecognitionTests: XCTestCase {

    private static let conversationId = "6ab16c0b67c87be0efa9a50e"
    private static let messageId = "6ab37099918d1dc34001a94d"

    private func servedMessage(messageType: String) throws -> APIMessage {
        let json = """
        {"id":"\(Self.messageId)","conversationId":"\(Self.conversationId)","senderId":"part-author",
         "content":"Où dîner ?","messageType":"\(messageType)","messageSource":"user",
         "createdAt":"2026-10-20T11:00:00.000Z","updatedAt":"2026-10-20T11:00:00.000Z"}
        """
        return try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: Data(json.utf8))
    }

    private func subject(messageType: String?, metadata: MessageContentKind.Metadata = .empty) -> MessageContentKind.Subject {
        MessageContentKind.Subject(id: Self.messageId, content: "Où dîner ?", messageType: messageType, metadata: metadata)
    }

    private func actions(on subject: MessageContentKind.Subject) -> MessageActionPolicy.Result {
        MessageActionPolicy.actions(for: MessageActionPolicy.Input(
            message: MessageActionPolicy.Message(
                subject: subject,
                senderId: "part-author",
                authorUserId: "user-author",
                createdAt: Date(timeIntervalSince1970: 1_792_494_000)
            ),
            conversation: MessageActionPolicy.Conversation(type: "group", defaultWriteRole: "everyone"),
            viewer: ConversationViewerAuthority(
                id: "user-viewer",
                participantId: "part-viewer",
                hasAccount: true,
                isAnonymous: false,
                platformRoleRaw: "USER",
                conversationRoleRaw: "member",
                isActiveMember: true,
                canSendMessages: true,
                isDeclaredMinor: false
            ),
            now: Date(timeIntervalSince1970: 1_792_497_600)
        ))
    }

    // MARK: - Projection API

    func test_toMessage_pollServedByTheGateway_isAPollWithItsIds() throws {
        let message = try servedMessage(messageType: "poll").toMessage(currentUserId: "user-viewer")

        XCTAssertEqual(message.messageType, .poll)
        XCTAssertEqual(message.id, Self.messageId)
        XCTAssertEqual(message.conversationId, Self.conversationId)
        XCTAssertEqual(message.content, "Où dîner ?")
    }

    func test_toMessage_pollTypeInUpperCase_isStillAPoll() throws {
        let message = try servedMessage(messageType: "POLL").toMessage(currentUserId: "user-viewer")

        XCTAssertEqual(message.messageType, .poll)
    }

    func test_toMessage_plainText_isNotAPoll() throws {
        let message = try servedMessage(messageType: "text").toMessage(currentUserId: "user-viewer")

        XCTAssertEqual(message.messageType, .text)
    }

    func test_toMessage_typeTheAppDoesNotKnow_staysText() throws {
        let message = try servedMessage(messageType: "hologram").toMessage(currentUserId: "user-viewer")

        XCTAssertEqual(message.messageType, .text)
        XCTAssertEqual(MeeshyMessage.MessageType.served(nil), .text)
        XCTAssertEqual(MeeshyMessage.MessageType.served("sticker"), .sticker, "#23147 : le type sticker est connu")
    }

    func test_messageType_pollSurvivesItsOwnCoding() throws {
        let message = MeeshyMessage(conversationId: Self.conversationId, content: "Où dîner ?", messageType: .poll)

        let decoded = try JSONDecoder().decode(MeeshyMessage.self, from: JSONEncoder().encode(message))

        XCTAssertEqual(decoded.messageType, .poll)
        XCTAssertEqual(MeeshyMessage.MessageType.poll.rawValue, "poll")
    }

    // MARK: - Type de contenu

    func test_shape_messageTypedPollWithoutMetadata_isAPoll() {
        XCTAssertEqual(MessageContentKind.shape(of: subject(messageType: "poll")).kind, .poll)
    }

    func test_shape_metadataCarryingAPoll_isStillAPoll() {
        let carried = subject(messageType: "text", metadata: MessageContentKind.Metadata(carriesPoll: true))

        XCTAssertEqual(MessageContentKind.shape(of: carried).kind, .poll)
    }

    func test_shape_plainText_isNotAPoll() {
        XCTAssertEqual(MessageContentKind.shape(of: subject(messageType: "text")).kind, .text)
    }

    func test_shape_deletedPoll_isDeleted() {
        let deleted = MessageContentKind.Subject(id: Self.messageId, messageType: "poll", deletedAt: Date(timeIntervalSince1970: 1_792_497_000))

        XCTAssertEqual(MessageContentKind.shape(of: deleted).kind, .deleted)
    }

    func test_shape_projectedPollMessage_isAPollByItsRawType() throws {
        let message = try servedMessage(messageType: "poll").toMessage(currentUserId: "user-viewer")

        let kind = MessageContentKind.shape(of: subject(messageType: message.messageType.rawValue)).kind

        XCTAssertEqual(kind, .poll)
    }

    // MARK: - Ce qu'un lecteur peut en faire

    func test_actions_onAPollMessage_offerViewResults() {
        let result = actions(on: subject(messageType: "poll"))

        XCTAssertEqual(result.content.kind, .poll)
        XCTAssertTrue(result.groups.primary.contains(.viewResults))
    }

    func test_actions_onAPlainText_doNotOfferViewResults() {
        let result = actions(on: subject(messageType: "text"))
        let offered = result.groups.primary + result.groups.organize + result.groups.more

        XCTAssertFalse(offered.contains(.viewResults))
    }
}
