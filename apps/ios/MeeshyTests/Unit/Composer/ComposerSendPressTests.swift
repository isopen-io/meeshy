import XCTest
@testable import Meeshy
import MeeshySDK

/// Le geste d'Envoyer (#23151, #23152) : toucher envoie ; un appui bref puis un
/// glissé vertical règle la taille, lâcher envoie à ce palier ; un appui long
/// IMMOBILE ouvre les cadres à mots ; glisser loin de côté annule.
final class ComposerSendPressTests: XCTestCase {

    private func press(_ moves: [(TimeInterval, CGSize)], scales: Bool = true) -> ComposerSendPress {
        moves.reduce(into: ComposerSendPress(scales: scales)) { $0.move(elapsed: $1.0, translation: $1.1) }
    }

    func test_aTap_sendsWithoutChangingTheSize() {
        XCTAssertEqual(ComposerSendPress(scales: true).end(), .send(step: nil))
    }

    func test_aQuickSwipeBeforeTheDelay_staysATap() {
        XCTAssertEqual(press([(0.05, CGSize(width: 0, height: -60))]).end(), .send(step: nil))
    }

    func test_aBriefHoldThenUp_growsAndSendsAtThatStep() {
        let sut = press([(0.25, CGSize(width: 0, height: -2 * MessageTextScale.stepDistance))])
        XCTAssertEqual(sut.phase, .scaling(step: 2))
        XCTAssertEqual(sut.end(), .send(step: 2))
    }

    func test_aBriefHoldThenDown_shrinks() {
        XCTAssertEqual(press([(0.25, CGSize(width: 0, height: MessageTextScale.stepDistance))]).end(), .send(step: -1))
    }

    func test_comingBackToTheStart_sendsAtTheDefaultSize() {
        let sut = press([(0.25, CGSize(width: 0, height: -60)), (0.5, CGSize(width: 0, height: 0))])
        XCTAssertEqual(sut.end(), .send(step: 0))
    }

    func test_aStillLongPress_opensTheTextStickers_andSendsNothing() {
        var sut = ComposerSendPress(scales: true)
        XCTAssertTrue(sut.longPressFired())
        XCTAssertEqual(sut.end(), .none)
    }

    func test_onceScaling_theLongPressNoLongerOpensTheSheet() {
        var sut = press([(0.25, CGSize(width: 0, height: -40))])
        XCTAssertFalse(sut.longPressFired())
        XCTAssertEqual(sut.end(), .send(step: 1))
    }

    func test_slidingFarSideways_cancelsTheSend() {
        XCTAssertEqual(press([(0.3, CGSize(width: 120, height: -10))]).end(), .none)
    }

    func test_aHostWithoutEffects_neverScales() {
        XCTAssertEqual(press([(0.25, CGSize(width: 0, height: -80))], scales: false).end(), .send(step: nil))
    }
}
