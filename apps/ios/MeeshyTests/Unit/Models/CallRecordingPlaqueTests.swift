import XCTest
@testable import Meeshy

/// #24194 — la demande d'enregistrement et ses suites passent par LA PLAQUE de la barre du bas, au même
/// endroit et de la même façon que les autres demandes. En haut ne reste que la capsule durable
/// (« En attente de l'accord de tous… » puis « Enregistrement en cours »), visible chez tous.
/// Le consentement reste fail-closed : sans réponse, rien ne s'enregistre.
@MainActor
final class CallRecordingPlaqueTests: XCTestCase {

    private func pending(mustAnswer: Bool) -> CallRecordingPhase {
        .pending(callId: "c", recordingId: "r", requesterId: "u-karim", mine: false, mustAnswer: mustAnswer)
    }

    private let recording = CallRecordingPhase.recording(callId: "c", recordingId: "r", recorderId: "u", mine: false)

    // MARK: - La demande

    func test_whoMustAnswer_getsTheQuestionInThePlaque_withRefuseAndAccept() throws {
        let plaque = try XCTUnwrap(CallRecordingPlaques.consent(phase: pending(mustAnswer: true), kind: .video, requesterName: "Karim"))
        XCTAssertEqual(plaque.id, CallRecordingPlaques.consentId)
        XCTAssertEqual(plaque.text, CallRecordingCopy.ask(name: "Karim", kind: .video))
        XCTAssertEqual(plaque.kind, .request(accept: CallRecordingCopy.accept, decline: CallRecordingCopy.refuse))
    }

    func test_noQuestion_onceAnswered_norForTheRequester_norWhileRecording() {
        for phase in [pending(mustAnswer: false), .asking(callId: "c"), recording, .idle] {
            XCTAssertNil(CallRecordingPlaques.consent(phase: phase, kind: .audio, requesterName: "Karim"), "\(phase)")
        }
    }

    // MARK: - Les suites

    func test_everyOutcome_isAnAnnouncement_thatLeavesAlone() {
        let notices: [CallRecordingNotice] = [
            .stopped(reason: "refused", wasRecording: false),
            .stopped(reason: "timeout", wasRecording: false),
            .stopped(reason: "participant-joined", wasRecording: true),
            .unavailable(code: "X"),
            .saved,
            .saveFailed,
        ]
        for notice in notices {
            let plaque = CallRecordingPlaques.notice(notice)
            XCTAssertEqual(plaque.kind, .announcement)
            XCTAssertEqual(plaque.text, CallRecordingCopy.notice(notice))
            XCTAssertNotEqual(plaque.id, CallRecordingPlaques.consentId)
        }
    }

    // MARK: - En haut, la seule capsule durable

    func test_topCapsule_isTheWaitingOrRecordingState_neverTheQuestion() {
        XCTAssertFalse(pending(mustAnswer: true).showsTopCapsule, "la question vit dans la plaque")
        XCTAssertTrue(pending(mustAnswer: false).showsTopCapsule)
        XCTAssertTrue(CallRecordingPhase.asking(callId: "c").showsTopCapsule)
        XCTAssertTrue(recording.showsTopCapsule)
        XCTAssertFalse(CallRecordingPhase.idle.showsTopCapsule)
    }

    // MARK: - Le câblage

    func test_theStackBridgesTheRecordingToThePlaque_andTheTopCardIsGone() throws {
        let stack = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallTopBannerStackView.swift"))
        XCTAssertTrue(stack.contains(".modifier(CallRecordingPlaqueBridge("))
        let controls = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallRecordingControls.swift"))
        XCTAssertFalse(controls.contains("consentCard"), "plus de carte d'accord en haut")
        XCTAssertFalse(controls.contains("noticePill"), "plus d'avis de fin en haut")
        let bridge = try XCTUnwrap(DeclarationBodyScanner.body(containing: "struct CallRecordingPlaqueBridge", in: controls))
        XCTAssertTrue(bridge.contains("controls.dismissPlaque(id: CallRecordingPlaques.consentId)"), "une question devenue sans objet quitte la plaque")
        XCTAssertTrue(bridge.contains("onNoticeShown()"), "l'avis passe une fois dans la plaque, puis le contrôleur l'oublie")
    }

    /// Recette du 2026-12-17 : A, resté en forme réduite, n'avait jamais lu `CallManager.recording` (`lazy`).
    /// La demande de B arrivait sans contrôleur pour l'entendre et se perdait : A ne voyait jamais la
    /// question, même en rouvrant l'appel. L'appel établi met le contrôleur à l'écoute.
    func test_anEstablishedCall_listensForRecordingRequests_evenWithoutTheCallScreen() throws {
        let connection = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager+Connection.swift"))
        let after = try XCTUnwrap(connection.range(of: "callState = .connected")).upperBound
        XCTAssertTrue(connection[after...].prefix(400).contains("listenForRecordingRequests()"))
        let recording = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager+Recording.swift"))
        let body = try XCTUnwrap(DeclarationBodyScanner.body(containing: "func listenForRecordingRequests()", in: recording))
        XCTAssertTrue(body.contains("_ = recording"))
    }
}
