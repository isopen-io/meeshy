import XCTest
@testable import Meeshy

/// #24274 — la sonnerie devenait l'écran de fin d'une image à l'autre : l'avatar et le nom glissent
/// désormais de leur place de sonnerie à leur place de fin, le reste en fondu.
@MainActor
final class CallStageMorphTests: XCTestCase {

    func test_phase_separatesRingingFromTheEndScreen_andKeepsTheLiveCallOnePhase() {
        XCTAssertEqual(CallStageMorph.phase(.ringing(isOutgoing: true)), .ringing)
        XCTAssertEqual(CallStageMorph.phase(.offering), .ringing)
        XCTAssertEqual(CallStageMorph.phase(.ended(reason: .missed)), .ended)
        XCTAssertEqual(CallStageMorph.phase(.connected), CallStageMorph.phase(.reconnecting(attempt: 2)))
        XCTAssertNotEqual(CallStageMorph.phase(.ringing(isOutgoing: true)), CallStageMorph.phase(.ended(reason: .rejected)))
    }

    func test_ringingAndEndScreens_shareTheAvatar_andTheNameCrossfades_andTheStageAnimatesOnItsPhase() throws {
        let states = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallView+States.swift"))
        XCTAssertEqual(states.components(separatedBy: ".matchedGeometryEffect(id: CallStageMorph.avatar, in: stageNamespace)").count - 1, 2)
        XCTAssertFalse(states.contains("CallStageMorph.name"), "le nom se fond : partager son cadre le tronquait, partager sa seule position figeait l'écran de fin")

        let view = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallView.swift"))
        XCTAssertTrue(view.contains("@Namespace var stageNamespace"))
        XCTAssertTrue(view.contains(".animation(MeeshyMotion.animation(.morph, reduce: reduceMotion), value: CallStageMorph.phase(callManager.callState))"))
    }

    /// L'offre « Laisser un message » arrive après l'état de fin : sans place réservée, son insertion recentrait
    /// l'avatar et le nom d'un coup, 26 pt plus bas.
    func test_endActions_reserveTheirHeight_andFadeInWhenTheOfferArrives() throws {
        let actions = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallVoicemailPanel.swift"))
        XCTAssertTrue(actions.contains(".frame(minHeight: CallEndedPill.rowHeight, alignment: .top)"))
        XCTAssertTrue(actions.contains(".animation(MeeshyMotion.animation(.morph, reduce: reduceMotion), value: callManager.voicemailOffer != nil)"))
        XCTAssertGreaterThanOrEqual(CallEndedPill.rowHeight, 44)
    }

    /// La barre du haut vit hors de la scène animée : elle disparaissait en une image à la fin d'une sonnerie.
    func test_ringingChromeAndRingingView_leaveByAFade() throws {
        let view = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallView.swift"))
        XCTAssertTrue(view.contains("AnyView(topChrome).transition(CallStageMorph.fade(reduce: reduceMotion))"))
        let states = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallView+States.swift"))
        XCTAssertTrue(states.contains(".transition(CallStageMorph.fade(reduce: reduceMotion))"))
    }
}
