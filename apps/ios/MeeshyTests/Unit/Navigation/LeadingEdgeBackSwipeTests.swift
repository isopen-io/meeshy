import XCTest
import SwiftUI
@testable import Meeshy

/// **Un flux ouvert depuis une conversation se referme par le bord de début**
/// (#21339) : le geste suit le doigt, reste annulable jusqu'à 75 % de la
/// largeur, et ne part que d'une lisière de 20 pt.
@MainActor
final class LeadingEdgeBackSwipeTests: XCTestCase {

    func test_offset_followsTheFingerTowardTheReadingBack_only() {
        XCTAssertEqual(LeadingEdgeBackSwipe.offset(translation: 120, layoutDirection: .leftToRight), 120)
        XCTAssertEqual(LeadingEdgeBackSwipe.offset(translation: -40, layoutDirection: .leftToRight), 0)
    }

    func test_offset_inRightToLeft_followsTheMirroredEdge() {
        XCTAssertEqual(LeadingEdgeBackSwipe.offset(translation: -120, layoutDirection: .rightToLeft), 120)
        XCTAssertEqual(LeadingEdgeBackSwipe.offset(translation: 40, layoutDirection: .rightToLeft), 0)
    }

    func test_completes_whenTheReleaseLandsPastThreeQuarters() {
        XCTAssertTrue(LeadingEdgeBackSwipe.completes(translation: 320, predictedTranslation: 330,
                                                     width: 400, layoutDirection: .leftToRight))
    }

    func test_completes_aFastFlick_evenFromAShortDistance() {
        XCTAssertTrue(LeadingEdgeBackSwipe.completes(translation: 90, predictedTranslation: 380,
                                                     width: 400, layoutDirection: .leftToRight))
    }

    func test_cancels_whenTheFingerComesBackBeforeReleasing() {
        XCTAssertFalse(LeadingEdgeBackSwipe.completes(translation: 320, predictedTranslation: 180,
                                                      width: 400, layoutDirection: .leftToRight),
                       "revenu en arrière avant de lâcher : le geste s'annule")
    }

    func test_cancels_aShortSlowDrag() {
        XCTAssertFalse(LeadingEdgeBackSwipe.completes(translation: 120, predictedTranslation: 130,
                                                      width: 400, layoutDirection: .leftToRight))
    }

    func test_completes_inRightToLeft_toward_theLeft() {
        XCTAssertTrue(LeadingEdgeBackSwipe.completes(translation: -320, predictedTranslation: -340,
                                                     width: 400, layoutDirection: .rightToLeft))
        XCTAssertFalse(LeadingEdgeBackSwipe.completes(translation: 320, predictedTranslation: 340,
                                                      width: 400, layoutDirection: .rightToLeft))
    }

    func test_completes_neverWithoutAWidth() {
        XCTAssertFalse(LeadingEdgeBackSwipe.completes(translation: 320, predictedTranslation: 340,
                                                      width: 0, layoutDirection: .leftToRight))
    }

    func test_strip_isTheSystemEdgeWidth() {
        XCTAssertEqual(LeadingEdgeBackSwipe.stripWidth, 20)
    }

    // MARK: - Qui le porte

    func test_feedShownOverAConversation_returnsToItByTheEdge() {
        XCTAssertTrue(ContentFlowReturn.feedReturnsByEdge(feedIsShown: true, routeIsEmpty: false))
    }

    func test_feedOpenedFromTheList_keepsItsOwnGestures() {
        XCTAssertFalse(ContentFlowReturn.feedReturnsByEdge(feedIsShown: true, routeIsEmpty: true))
        XCTAssertFalse(ContentFlowReturn.feedReturnsByEdge(feedIsShown: false, routeIsEmpty: false))
    }

    func test_storyOverAConversation_returnsToItByTheEdge() {
        XCTAssertTrue(ContentFlowReturn.storyReturnsByEdge(coversConversation: true, routeIsEmpty: true))
        XCTAssertTrue(ContentFlowReturn.storyReturnsByEdge(coversConversation: false, routeIsEmpty: false))
        XCTAssertFalse(ContentFlowReturn.storyReturnsByEdge(coversConversation: false, routeIsEmpty: true))
    }
}
