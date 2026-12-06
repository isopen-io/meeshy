import XCTest
import MeeshyUI
@testable import Meeshy

/// #21691 — la barre de réaction rapide paraît PRÈS de la bulle qui l'ouvre :
/// au début de la bulle pour un message reçu, à sa fin pour un message envoyé,
/// bornée à l'écran par la marge `lg`, et son rebond part de ce côté-là.
@MainActor
final class QuickReactionBarPlacementTests: XCTestCase {

    func test_horizontal_receivedMessage_sitsAtTheBubbleStart() {
        let placement = QuickReactionBarPlacement.horizontal(isMe: false, isRightToLeft: false)
        XCTAssertEqual(placement.side, .leading)
        XCTAssertEqual(placement.scaleAnchorX, 0)
    }

    func test_horizontal_sentMessage_sitsAtTheBubbleEnd() {
        let placement = QuickReactionBarPlacement.horizontal(isMe: true, isRightToLeft: false)
        XCTAssertEqual(placement.side, .trailing)
        XCTAssertEqual(placement.scaleAnchorX, 1)
    }

    func test_horizontal_rightToLeft_keepsTheSideButMirrorsThePhysicalAnchor() {
        let received = QuickReactionBarPlacement.horizontal(isMe: false, isRightToLeft: true)
        let sent = QuickReactionBarPlacement.horizontal(isMe: true, isRightToLeft: true)
        XCTAssertEqual(received.side, .leading, "le début de la bulle reste le début, la mise en page le reflète")
        XCTAssertEqual(received.scaleAnchorX, 1, "en lecture de droite à gauche, le début est à droite")
        XCTAssertEqual(sent.side, .trailing)
        XCTAssertEqual(sent.scaleAnchorX, 0)
    }

    func test_horizontal_unknownMessage_fallsBackToTheStart() {
        let placement = QuickReactionBarPlacement.horizontal(isMe: nil, isRightToLeft: false)
        XCTAssertEqual(placement.side, .leading)
    }

    func test_screenMargin_isTheLargeSpacing() {
        XCTAssertEqual(QuickReactionBarPlacement.screenMargin, MeeshySpacing.lg)
    }

    func test_compute_belowTheBubble_clampedUnderTheHeader() {
        let result = QuickReactionBarPlacement.compute(
            anchor: CGRect(x: 0, y: 10, width: 300, height: 40),
            container: CGRect(x: 0, y: 0, width: 390, height: 800),
            barHeight: 56, topLimit: 96, composerHeight: 60, gap: 16
        )
        XCTAssertEqual(result.inset, 96)
    }
}
