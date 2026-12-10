import XCTest
@testable import Meeshy
import MeeshySDK

/// La bulle rend le texte à la taille choisie à l'envoi (#23152).
@MainActor
final class BubbleTextScaleTests: XCTestCase {

    private func message(step: Int) -> Message {
        var message = Message(id: "m1", conversationId: "c1", senderId: "u2", content: "Bonjour", senderName: "Demo", isMe: false)
        var flags = message.effects.flags
        flags.textScaleStep = step
        message.effects.flags = flags
        return message
    }

    func test_text_withoutStep_keepsTheReadersSize() {
        XCTAssertEqual(BubbleContent.text(raw: "Bonjour", of: message(step: 0)).fontScale, 1)
    }

    func test_text_withAStep_carriesItsFactor() {
        XCTAssertEqual(BubbleContent.text(raw: "Bonjour", of: message(step: 3)).fontScale, MessageTextScale.factor(3))
        XCTAssertLessThan(BubbleContent.text(raw: "Bonjour", of: message(step: -2)).fontScale, 1)
    }

    func test_theBubbleText_isDrawnAtTheScaledSize() throws {
        let footer = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout+Footer.swift"))
        XCTAssertTrue(footer.contains("fontSize: BubbleExpandableText.baseFontSize * (content.text?.fontScale ?? 1)"))
    }
}
