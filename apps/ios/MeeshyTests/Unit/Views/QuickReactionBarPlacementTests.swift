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

    // MARK: - #25182 — la barre armée a toujours sa place au-dessus de la bulle

    private let screen = CGRect(x: 0, y: 0, width: 393, height: 852)

    func test_roomShortfall_bubbleLowEnough_isZero() {
        let bubble = CGRect(x: 16, y: 400, width: 200, height: 60)
        XCTAssertEqual(QuickReactionBarPlacement.roomShortfall(anchor: bubble, container: screen, barHeight: 56, topLimit: 96, gap: 16), 0)
    }

    func test_roomShortfall_bubbleUnderTheHeader_isWhatTheBarLacks() {
        let bubble = CGRect(x: 16, y: 120, width: 200, height: 60)
        let shortfall = QuickReactionBarPlacement.roomShortfall(anchor: bubble, container: screen, barHeight: 56, topLimit: 96, gap: 16)
        XCTAssertEqual(shortfall, 96 + 56 + 16 - 120, "le fil descend juste assez pour que la barre tienne sous l'en-tête")
    }

    func test_roomShortfall_thenTheArmedBar_sitsAboveTheBubble_withoutCoveringIt() {
        let bubble = CGRect(x: 16, y: 110, width: 200, height: 60)
        let shortfall = QuickReactionBarPlacement.roomShortfall(anchor: bubble, container: screen, barHeight: 56, topLimit: 96, gap: 16)
        let moved = bubble.offsetBy(dx: 0, dy: shortfall)
        let inset = QuickReactionBarPlacement.computeArmed(anchor: moved, container: screen, barHeight: 56, topLimit: 96, bottomClearance: 300, gap: 16).inset
        XCTAssertLessThanOrEqual(inset + 56 + 16, moved.minY, "la barre se pose au-dessus de la bulle, sans la recouvrir")
        XCTAssertGreaterThanOrEqual(inset, 96, "et jamais sous l'en-tête")
    }

    func test_roomShortfall_bubbleScrolledOutAbove_bringsItsTopBackUnderTheBar() {
        let bubble = CGRect(x: 16, y: -80, width: 200, height: 60)
        XCTAssertEqual(QuickReactionBarPlacement.roomShortfall(anchor: bubble, container: screen, barHeight: 56, topLimit: 96, gap: 16), 96 + 56 + 16 + 80)
    }

    func test_roomShortfall_noAnchor_isZero() {
        XCTAssertEqual(QuickReactionBarPlacement.roomShortfall(anchor: nil, container: screen, barHeight: 56, topLimit: 96, gap: 16), 0)
    }

    func test_contentNudge_isClampedToWhatTheThreadCanStillScroll() {
        XCTAssertEqual(MessageListContentNudge.applicableDistance(requested: 80, currentOffset: 100, maxOffset: 400), 80)
        XCTAssertEqual(MessageListContentNudge.applicableDistance(requested: 80, currentOffset: 360, maxOffset: 400), 40, "au plus ancien message, le fil ne descend que de ce qui reste")
        XCTAssertEqual(MessageListContentNudge.applicableDistance(requested: 80, currentOffset: 420, maxOffset: 400), 0)
        XCTAssertEqual(MessageListContentNudge.applicableDistance(requested: -10, currentOffset: 100, maxOffset: 400), 0, "jamais vers le haut")
    }
}
