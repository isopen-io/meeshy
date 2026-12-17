import XCTest
@testable import Meeshy

/// #24226 — quand l'appel n'est pas en grand (vignette, PiP, autre écran), la demande d'enregistrement arrive
/// quand même : une feuille posée sur toute l'app, comme « Tu es où ? ». En plein écran, elle reste dans la plaque.
/// Fail-closed : fermer la feuille ne répond rien, et sans réponse rien ne s'enregistre.
@MainActor
final class CallRecordingConsentAwayTests: XCTestCase {

    private func pending(mustAnswer: Bool) -> CallRecordingPhase {
        .pending(callId: "c", recordingId: "r1", requesterId: "u-karim", mine: false, mustAnswer: mustAnswer)
    }

    func test_awayFromTheCallScreen_theQuestionComesAsASheet() throws {
        for mode in [CallDisplayMode.pip, .bubble, .banner] {
            let question = try XCTUnwrap(CallRecordingConsentAway.question(phase: pending(mustAnswer: true), kind: .video, requesterName: "Karim", displayMode: mode, dismissedRecordingId: nil), "\(mode)")
            XCTAssertEqual(question.plaque.text, CallRecordingCopy.ask(name: "Karim", kind: .video))
            XCTAssertEqual(question.recordingId, "r1")
        }
    }

    func test_onTheCallScreen_theQuestionStaysInThePlaque() {
        XCTAssertNil(CallRecordingConsentAway.question(phase: pending(mustAnswer: true), kind: .audio, requesterName: "Karim", displayMode: .fullScreen, dismissedRecordingId: nil))
    }

    func test_noSheet_onceAnswered_orWhenDismissed() {
        let away = CallDisplayMode.bubble
        XCTAssertNil(CallRecordingConsentAway.question(phase: pending(mustAnswer: false), kind: .audio, requesterName: "Karim", displayMode: away, dismissedRecordingId: nil))
        XCTAssertNil(CallRecordingConsentAway.question(phase: pending(mustAnswer: true), kind: .audio, requesterName: "Karim", displayMode: away, dismissedRecordingId: "r1"), "fermée, elle ne revient pas pour la même demande")
        XCTAssertNotNil(CallRecordingConsentAway.question(phase: pending(mustAnswer: true), kind: .audio, requesterName: "Karim", displayMode: away, dismissedRecordingId: "r0"), "une nouvelle demande revient")
    }

    func test_theRootPresentationLayer_hostsTheAwaySheet() throws {
        let layer = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/RootLayers/CallPresentationLayer.swift"))
        XCTAssertTrue(layer.contains("CallRecordingConsentAwayHost(recording: callManager.recording"))
    }
}
