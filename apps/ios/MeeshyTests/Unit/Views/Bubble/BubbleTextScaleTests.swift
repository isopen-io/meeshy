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

    /// Les modes de lecture « Script » et rivière rendent le texte par leurs propres vues : elles lisent le même facteur.
    func test_theReadingModes_drawTheTextAtTheScaledSize() throws {
        let focal = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Focal/Row/FocalRow.swift"))
        XCTAssertTrue(focal.contains("FocalMetrics.Text.size * (content.text?.fontScale ?? 1)"))
        let river = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/River/View/RiverBubbleView.swift"))
        XCTAssertTrue(river.contains("fontSize: FocalMetrics.Text.size * content.textScale"))
        let mapping = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/River/Core/RiverConversationMapping.swift"))
        XCTAssertTrue(mapping.contains("textScale: MessageTextScale.factor(message.effects.flags.textScaleStep)"))
    }
}
