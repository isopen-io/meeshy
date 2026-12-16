import XCTest
@testable import Meeshy

/// **Dans la conversation de l'appel, le compteur d'en-tête suffit** (#18457,
/// #24156, directive porteur du 2026-12-16) : ni bandeau ni vignette, en audio
/// comme en vidéo. Ailleurs, une seule forme à la fois ; le plein écran et le
/// PiP système gardent la main.
@MainActor
final class CallReducedPresenceTests: XCTestCase {

    private func presence(
        _ mode: CallDisplayMode,
        isActive: Bool = true,
        systemPiP: Bool = false,
        inConversation: Bool = false,
        video: Bool = false
    ) -> CallReducedPresence {
        CallReducedPresence.resolve(
            displayMode: mode, isActive: isActive, isSystemPiPActive: systemPiP,
            isInCallConversation: inConversation, isVideo: video
        )
    }

    // MARK: - Hors de la conversation de l'appel : rien ne change

    func test_elsewhere_pipModeShowsThePill_bubbleModeShowsTheBubble() {
        XCTAssertEqual(presence(.pip), .pill)
        XCTAssertEqual(presence(.bubble), .bubble)
        XCTAssertEqual(presence(.pip, video: true), .pill, "la vidéo n'ouvre la vignette que DANS la conversation de l'appel")
    }

    func test_fullScreenSystemPiPOrNoCall_showNothingReduced() {
        XCTAssertEqual(presence(.fullScreen), .none)
        XCTAssertEqual(presence(.pip, systemPiP: true), .none, "le PiP système est lui-même le point de retour")
        XCTAssertEqual(presence(.bubble, isActive: false), .none)
        XCTAssertEqual(presence(.pip, isActive: true, inConversation: true, video: true), .headerOnly)
        XCTAssertEqual(presence(.pip, systemPiP: true, inConversation: true, video: true), .none)
    }

    // MARK: - Dans la conversation de l'appel

    func test_inTheCallConversation_audioLeavesOnlyTheHeaderChip() {
        XCTAssertEqual(presence(.pip, inConversation: true), .headerOnly)
        XCTAssertEqual(presence(.bubble, inConversation: true), .headerOnly, "la bulle se tait aussi : la puce est déjà là")
    }

    func test_inTheCallConversation_videoAlsoLeavesOnlyTheHeaderCounter() {
        XCTAssertEqual(presence(.pip, inConversation: true, video: true), .headerOnly)
        XCTAssertEqual(presence(.bubble, inConversation: true, video: true), .headerOnly, "#24156 — la vignette n'a rien à y ajouter au compteur")
    }

    // MARK: - Qui est « la conversation de l'appel »

    func test_isInCallConversation_requiresBothIdsAndEquality() {
        XCTAssertTrue(CallReducedPresence.isInCallConversation(visibleConversationId: "c1", callConversationId: "c1"))
        XCTAssertFalse(CallReducedPresence.isInCallConversation(visibleConversationId: "c2", callConversationId: "c1"))
        XCTAssertFalse(CallReducedPresence.isInCallConversation(visibleConversationId: nil, callConversationId: "c1"), "aucune conversation à l'écran")
        XCTAssertFalse(CallReducedPresence.isInCallConversation(visibleConversationId: "c1", callConversationId: nil), "un appel sans conversation connue n'est celle d'aucun écran")
    }

    // MARK: - #19701 — une seule forme : la vignette rectangulaire, sans palier cercle

    func test_sizeTiers_areTheThreeVignetteSizes_noCircle() {
        XCTAssertEqual(CallBubbleSizeTier.allCases, [.small, .medium, .large])
    }

    // MARK: - Les deux portes passent par la loi

    func test_thePill_isSilentInTheCallConversation_unlessNothingChanged() {
        XCTAssertTrue(FloatingCallPillView.isShowingPill(displayMode: .pip, callState: .connected, isSystemPiPActive: false))
        XCTAssertFalse(FloatingCallPillView.isShowingPill(
            displayMode: .pip, callState: .connected, isSystemPiPActive: false, isInCallConversation: true
        ))
        XCTAssertFalse(FloatingCallPillView.isShowingPill(
            displayMode: .pip, callState: .connected, isSystemPiPActive: false, isInCallConversation: true, isVideo: true
        ), "en vidéo non plus : le compteur d'en-tête suffit")
    }

    func test_theBubble_hidesInTheCallConversation_audioAndVideo() {
        XCTAssertFalse(CallReturnPoint.showsBubble(
            displayMode: .bubble, callState: .connected, isSystemPiPActive: false, isMainScreenCovered: false,
            isInCallConversation: true
        ))
        XCTAssertFalse(CallReturnPoint.showsBubble(
            displayMode: .bubble, callState: .connected, isSystemPiPActive: false, isMainScreenCovered: false,
            isInCallConversation: true, isVideo: true
        ), "#24156 — dans sa conversation, l'appel n'est plus que le compteur d'en-tête")
        XCTAssertTrue(CallReturnPoint.showsBubble(
            displayMode: .bubble, callState: .connected, isSystemPiPActive: false, isMainScreenCovered: false
        ), "ailleurs, la bulle reste la bulle")
    }
}
