import Combine
import XCTest
@testable import Meeshy

/// #24193 — partager son écran se demande et se règle dans LA PLAQUE de la barre du bas : la demande
/// « Valider ici partage votre écran » attend sa réponse, l'échec s'y dit (#24187), et au retour dans
/// l'app pendant un partage la plaque propose de le continuer ou de l'arrêter.
@MainActor
final class CallScreenSharePlaqueTests: XCTestCase {

    private func makeControls() -> CallControlsController {
        CallControlsController(events: Empty().eraseToAnyPublisher())
    }

    // MARK: - Les plaques du partage

    func test_confirm_isARequest_thatWaitsForItsAnswer() {
        let plaque = CallPlaque.screenShareConfirm()
        XCTAssertTrue(plaque.isRequest)
        XCTAssertNil(plaque.autoDismissAfter)
        XCTAssertFalse(plaque.text.isEmpty)
    }

    func test_failure_isAnAnnouncement_thatLeavesAlone() {
        let plaque = CallPlaque.screenShareFailure()
        XCTAssertEqual(plaque.kind, .announcement)
        XCTAssertNotNil(plaque.autoDismissAfter)
        XCTAssertFalse(plaque.text.isEmpty)
    }

    func test_running_isARequest_toContinueOrStop() {
        let plaque = CallPlaque.screenShareRunning()
        XCTAssertTrue(plaque.isRequest)
        XCTAssertNotEqual(plaque.id, CallPlaque.screenShareConfirm().id)
    }

    // MARK: - Une demande porte sa réponse

    func test_answeringARequest_runsItsAnswer_andClosesThePlaque() {
        let controls = makeControls()
        var answers: [Bool] = []
        controls.post(.screenShareConfirm()) { answers.append($0) }

        controls.answerPlaque(id: CallPlaque.screenShareConfirm().id, accepted: true)

        XCTAssertEqual(answers, [true])
        XCTAssertNil(controls.plaques.current)
    }

    func test_aDeclinedRequest_answersFalse_once() {
        let controls = makeControls()
        var answers: [Bool] = []
        controls.post(.screenShareRunning()) { answers.append($0) }

        controls.answerPlaque(id: CallPlaque.screenShareRunning().id, accepted: false)
        controls.answerPlaque(id: CallPlaque.screenShareRunning().id, accepted: true)

        XCTAssertEqual(answers, [false])
    }

    func test_theEndOfTheCall_dropsTheWaitingAnswers() {
        let controls = makeControls()
        var answers: [Bool] = []
        controls.post(.screenShareConfirm()) { answers.append($0) }

        controls.callEnded()
        controls.answerPlaque(id: CallPlaque.screenShareConfirm().id, accepted: true)

        XCTAssertEqual(answers, [])
        XCTAssertNil(controls.plaques.current)
    }

    // MARK: - Le câblage

    /// Le bouton « Écran » ne lance plus la feuille système d'un toucher : il pose la demande dans la plaque,
    /// et c'est la réponse qui lance la diffusion. L'échec part dans la plaque, plus dans un toast.
    func test_theScreenShareButton_asksInThePlaque_andTheFailureIsSaidThere() throws {
        let pill = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallView+Pill.swift"))
        XCTAssertTrue(pill.contains("CallPlaqueRow(plaque: plaque, onAnswer: { callControls.answerPlaque(id: plaque.id, accepted: $0) }"))
        XCTAssertTrue(pill.contains("screenSharePicker.ask(controller: callManager.screenShare, controls: callControls)"))
        let controller = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Services/ScreenShare/CallScreenShareController.swift"))
        XCTAssertFalse(controller.contains("FeedbackToastManager"))
        XCTAssertTrue(controller.contains(".screenShareFailure()"))
    }
}
