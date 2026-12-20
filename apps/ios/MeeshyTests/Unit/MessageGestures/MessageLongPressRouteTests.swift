import XCTest
@testable import Meeshy

/// #25117 — l'appui long répond (planche `AppuiLong.dc.html`, règles 2, 3, 4
/// et 8) : la route que la loi du menu décide, et la barre d'emojis armée qui
/// suit la bulle quand le clavier monte et laisse le composeur au doigt.
@MainActor
final class MessageLongPressRouteTests: XCTestCase {

    private func offer(reply: Bool, react: Bool) -> MessageLongPressRoute.Offer {
        MessageLongPressRoute.Offer(canReply: reply, canReact: react)
    }

    // MARK: - Bêta éteinte : rien ne change

    func test_resolve_betaOff_opensTheMenu_whateverTheOffer() {
        for reply in [true, false] {
            for react in [true, false] {
                XCTAssertEqual(MessageLongPressRoute.resolve(betaEnabled: false, offer: offer(reply: reply, react: react), piece: nil), .overlayMenu)
            }
        }
    }

    // MARK: - Bêta allumée : la loi du menu décide

    func test_resolve_betaOn_replyAndReact_repliesWithTheBar() {
        XCTAssertEqual(MessageLongPressRoute.resolve(betaEnabled: true, offer: offer(reply: true, react: true), piece: nil),
                       .reply(pieceId: nil, withReactionBar: true))
    }

    func test_resolve_betaOn_replyWithoutReact_repliesWithoutTheBar() {
        XCTAssertEqual(MessageLongPressRoute.resolve(betaEnabled: true, offer: offer(reply: true, react: false), piece: nil),
                       .reply(pieceId: nil, withReactionBar: false))
    }

    func test_resolve_betaOn_reactWithoutReply_opensTheBarOnly() {
        XCTAssertEqual(MessageLongPressRoute.resolve(betaEnabled: true, offer: offer(reply: false, react: true), piece: nil),
                       .reactionBar(pieceId: nil))
    }

    func test_resolve_betaOn_neitherReplyNorReact_doesNothing() {
        XCTAssertEqual(MessageLongPressRoute.resolve(betaEnabled: true, offer: offer(reply: false, react: false), piece: nil), .nothing)
    }

    func test_resolve_betaOn_onAPiece_citesAndReactsToThePiece() {
        XCTAssertEqual(MessageLongPressRoute.resolve(betaEnabled: true, offer: offer(reply: true, react: true), piece: "p1"),
                       .reply(pieceId: "p1", withReactionBar: true))
        XCTAssertEqual(MessageLongPressRoute.resolve(betaEnabled: true, offer: offer(reply: false, react: true), piece: "p1"),
                       .reactionBar(pieceId: "p1"))
    }

    // MARK: - Le clavier

    func test_keyboardYields_onlyBeforeTheMenu() {
        XCTAssertTrue(MessageLongPressRoute.keyboardYields(betaEnabled: false))
        XCTAssertFalse(MessageLongPressRoute.keyboardYields(betaEnabled: true))
    }

    // MARK: - La barre suit la bulle quand le clavier monte (règle 3)

    func test_arming_anchor_risesWithTheKeyboard() {
        let arming = QuickReactionArming(pieceId: nil, keyboardHeightAtCapture: 0, composerHeightAtCapture: 60)
        let anchor = CGRect(x: 0, y: 600, width: 200, height: 40)
        XCTAssertEqual(arming.anchor(anchor, keyboardHeight: 300, composerHeight: 60)?.minY, 300)
    }

    func test_arming_anchor_risesWithTheReplyBannerToo() {
        let arming = QuickReactionArming(pieceId: nil, keyboardHeightAtCapture: 0, composerHeightAtCapture: 60)
        let anchor = CGRect(x: 0, y: 600, width: 200, height: 40)
        XCTAssertEqual(arming.anchor(anchor, keyboardHeight: 300, composerHeight: 110)?.minY, 250)
    }

    func test_arming_anchor_withoutCapturedFrame_staysNil() {
        let arming = QuickReactionArming(pieceId: nil, keyboardHeightAtCapture: 0, composerHeightAtCapture: 60)
        XCTAssertNil(arming.anchor(nil, keyboardHeight: 300, composerHeight: 60))
    }

    // MARK: - Le composeur reste au doigt (règle 4)

    func test_composerClearance_keyboardDown_coversComposerAndHomeIndicator() {
        XCTAssertEqual(QuickReactionArming.composerClearance(composerHeight: 60, keyboardHeight: 0, safeAreaBottom: 34), 94)
    }

    func test_composerClearance_keyboardUp_coversComposerAndKeyboard() {
        XCTAssertEqual(QuickReactionArming.composerClearance(composerHeight: 110, keyboardHeight: 336, safeAreaBottom: 34), 446)
    }

    // MARK: - La barre armée se pose AU-DESSUS de la bulle

    private let container = CGRect(x: 0, y: 0, width: 390, height: 844)

    private func armed(anchor: CGRect?, clearance: CGFloat = 446) -> CGFloat {
        QuickReactionBarPlacement.computeArmed(anchor: anchor, container: container, barHeight: 56, topLimit: 96,
                                               bottomClearance: clearance, gap: 16).inset
    }

    func test_computeArmed_visibleBubble_sitsAboveIt() {
        XCTAssertEqual(armed(anchor: CGRect(x: 0, y: 300, width: 200, height: 40)), 228)
    }

    func test_computeArmed_bubbleNearTheTop_clampsUnderTheHeader() {
        XCTAssertEqual(armed(anchor: CGRect(x: 0, y: 120, width: 200, height: 40)), 96)
    }

    func test_computeArmed_bubbleHiddenBehindTheComposer_sitsAboveTheReplyBanner() {
        XCTAssertEqual(armed(anchor: CGRect(x: 0, y: 500, width: 200, height: 40)), 844 - 446 - 16 - 56)
    }

    func test_computeArmed_bubbleScrolledAboveTheHeader_sitsAboveTheReplyBanner() {
        XCTAssertEqual(armed(anchor: CGRect(x: 0, y: 10, width: 200, height: 40)), 844 - 446 - 16 - 56)
    }

    func test_computeArmed_noAnchor_sitsAboveTheReplyBanner() {
        XCTAssertEqual(armed(anchor: nil), 844 - 446 - 16 - 56)
    }

    func test_computeArmed_neverClimbsAboveTheHeader_evenWhenTheKeyboardLeavesNoRoom() {
        XCTAssertEqual(armed(anchor: nil, clearance: 800), 96)
    }

    // MARK: - L'armement vit autant que la barre

    func test_overlayState_closingTheBar_dropsTheArming() {
        var state = ConversationOverlayState()
        state.quickReactionMessageId = "m1"
        state.quickReactionArming = QuickReactionArming(pieceId: "p1", keyboardHeightAtCapture: 0, composerHeightAtCapture: 60)
        state.quickReactionMessageId = nil
        XCTAssertNil(state.quickReactionArming)
    }
}
