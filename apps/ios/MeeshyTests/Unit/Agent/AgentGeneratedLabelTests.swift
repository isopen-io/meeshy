import XCTest
import MeeshySDK
@testable import Meeshy

/// « Généré par IA » sur tout message écrit par une intelligence artificielle, les anciens compris (#24282).
@MainActor
final class AgentGeneratedLabelTests: XCTestCase {
    private func message(source: MeeshyMessage.MessageSource, deletedAt: Date? = nil) -> MeeshyMessage {
        MeeshyMessage(id: UUID().uuidString, conversationId: "000000000000000000024282", senderId: "agent", content: "Bonjour",
                      messageSource: source, deletedAt: deletedAt, createdAt: Date(timeIntervalSince1970: 1_782_000_000),
                      senderName: "Meeshy", isMe: false)
    }

    private func content(_ message: MeeshyMessage) -> BubbleContent {
        BubbleContent(message: message, translations: [], preferredTranslation: nil, currentUserId: "me")
    }

    func test_bubbleContent_messageWrittenByTheAgent_isLabelled() {
        XCTAssertTrue(content(message(source: .agent)).isAgentGenerated)
    }

    func test_bubbleContent_messageWrittenByAPerson_isNotLabelled() {
        XCTAssertFalse(content(message(source: .user)).isAgentGenerated)
    }

    func test_applies_deletedMessage_hasNothingLeftToLabel() {
        XCTAssertFalse(AgentGeneratedLabel.applies(to: message(source: .agent, deletedAt: Date())))
        XCTAssertFalse(AgentGeneratedLabel.applies(to: message(source: .system)))
    }

    func test_bubbleContent_theLabelCountsInEquality() {
        let person = message(source: .user)
        var agent = person
        agent.messageSource = .agent
        XCTAssertNotEqual(content(person), content(agent))
    }

    func test_spoken_namesEveryOrigin_andOnlyThose() {
        XCTAssertNotEqual(AgentWording.generated, "agent.message.generated")
        XCTAssertEqual(MessageOriginLabels.spoken(isBring: false, isAgentGenerated: true), [AgentWording.generated])
        XCTAssertEqual(MessageOriginLabels.spoken(isBring: true, isAgentGenerated: false), [BringMarkPresentation.word])
        XCTAssertEqual(MessageOriginLabels.spoken(isBring: false, isAgentGenerated: false), [])
    }

    func test_riverContents_carryTheLabel_forTheAgentOnly() {
        let messages = [message(source: .agent), message(source: .user)]
        let geometry = RiverConversationMapping.resolveGeometry(messages: messages, viewerId: "me")
        let bubbles = RiverConversationMapping.contents(
            geometry: geometry, messages: messages, viewerId: "me",
            text: { $0.content }, time: { _ in "16:48" }
        )
        XCTAssertEqual(bubbles.map(\.isAgentGenerated).sorted { $0 && !$1 }, [true, false])
    }
}
