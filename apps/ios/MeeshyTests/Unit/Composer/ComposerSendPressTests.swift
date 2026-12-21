import XCTest
@testable import Meeshy
import MeeshySDK

/// Le geste d'Envoyer (#23151, #23152) : toucher envoie ; un appui bref puis un
/// glissé vertical règle la taille, lâcher envoie à ce palier ; glisser loin de
/// côté annule. L'appui long immobile n'ouvre rien : il est réservé à la
/// programmation des messages (#24574).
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

    func test_aStillLongPress_opensNothing_andTheReleaseSends() {
        let sut = press([(1.5, .zero)])
        XCTAssertEqual(sut.phase, .pressing)
        XCTAssertEqual(sut.end(), .send(step: nil))
    }

    func test_slidingFarSideways_cancelsTheSend() {
        XCTAssertEqual(press([(0.3, CGSize(width: 120, height: -10))]).end(), .none)
    }

    func test_aHostWithoutEffects_neverScales() {
        XCTAssertEqual(press([(0.25, CGSize(width: 0, height: -80))], scales: false).end(), .send(step: nil))
    }
}
