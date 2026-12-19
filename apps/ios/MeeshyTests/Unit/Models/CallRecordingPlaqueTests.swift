import XCTest
@testable import Meeshy

/// #24194 — la demande d'enregistrement et ses suites passent par LA PLAQUE de la barre du bas, au même
/// endroit et de la même façon que les autres demandes. #24255 — l'attente aussi : en haut ne reste que
/// « Enregistrement en cours », visible chez tous.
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

    /// #24255 — en haut ne reste que « Enregistrement en cours » : l'attente vit dans la plaque.
    func test_topCapsule_isOnlyTheRecordingState() {
        XCTAssertFalse(pending(mustAnswer: true).showsTopCapsule, "la question vit dans la plaque")
        XCTAssertFalse(pending(mustAnswer: false).showsTopCapsule, "l'attente vit dans la plaque")
        XCTAssertFalse(CallRecordingPhase.asking(callId: "c").showsTopCapsule, "l'attente vit dans la plaque")
        XCTAssertTrue(recording.showsTopCapsule)
        XCTAssertFalse(CallRecordingPhase.idle.showsTopCapsule)
    }

    // MARK: - L'attente (#24255)

    func test_waitingForEveryone_isAPlaque_withASingleCancel() throws {
        for phase in [CallRecordingPhase.asking(callId: "c"), pending(mustAnswer: false)] {
            let plaque = try XCTUnwrap(CallRecordingPlaques.waiting(phase: phase), "\(phase)")
            XCTAssertEqual(plaque.id, CallRecordingPlaques.waitingId)
            XCTAssertEqual(plaque.text, CallRecordingCopy.waiting)
            XCTAssertEqual(plaque.kind, .waiting(cancel: CallRecordingCopy.cancel))
            XCTAssertTrue(plaque.isRequest, "l'attente reste tant qu'elle dure")
            XCTAssertNil(plaque.autoDismissAfter)
        }
    }

    func test_noWaiting_whenIMustAnswer_whileRecording_orIdle() {
        for phase in [pending(mustAnswer: true), recording, .idle] {
            XCTAssertNil(CallRecordingPlaques.waiting(phase: phase), "\(phase)")
        }
    }

    func test_waitingPlaque_offersOnlyCancel_andTheBridgeRemovesItOnceOver() throws {
        let row = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallPlaqueRow.swift"))
        XCTAssertTrue(row.contains("case .waiting(let cancel) = plaque.kind"))
        let controls = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallRecordingControls.swift"))
        let bridge = try XCTUnwrap(DeclarationBodyScanner.body(containing: "struct CallRecordingPlaqueBridge", in: controls))
        XCTAssertTrue(bridge.contains("controls.dismissPlaque(id: CallRecordingPlaques.waitingId)"))
        let stack = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallTopBannerStackView.swift"))
        XCTAssertTrue(stack.contains("waiting: CallRecordingPlaques.waiting(phase: recording.phase)"))
    }

    /// #24255 — la plaque prend la ligne des informations secondaires, juste au-dessus des boutons :
    /// la note des sous-titres et « Journal » s'effacent tant qu'elle est là.
    func test_thePlaque_takesTheSecondaryLine_rightAboveTheButtons() throws {
        let pill = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallView+Pill.swift"))
        let band = try XCTUnwrap(pill.range(of: "captionsBand(hasOwnGlass: false"))
        let plaque = try XCTUnwrap(pill.range(of: "CallPlaqueRow("))
        let base = try XCTUnwrap(pill.range(of: "baseRow.transition"))
        XCTAssertLessThan(band.lowerBound, plaque.lowerBound, "sous les sous-titres")
        XCTAssertLessThan(plaque.lowerBound, base.lowerBound, "au-dessus des boutons")
        XCTAssertTrue(pill.contains("showsFooter: callControls.plaques.current == nil"))
        let captions = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallCaptionsViews.swift"))
        XCTAssertTrue(captions.contains("if showsFooter, note != nil || onOpenJournal != nil {"))
    }

    /// #24255 — les actions de la plaque sont des puces à la taille de « Journal », alignées sur la ligne des mots.
    func test_plaqueActions_areJournalSizedChips() throws {
        let row = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallPlaqueRow.swift"))
        let chip = try XCTUnwrap(DeclarationBodyScanner.body(containing: "struct CallPlaqueChip", in: row))
        XCTAssertTrue(chip.contains(".frame(height: CallJournalButtonMetrics.visualHeight)"))
        XCTAssertTrue(chip.contains(".padding(.vertical, CallJournalButtonMetrics.touchOutset)"))
        XCTAssertFalse(row.contains("CallEndedPill("), "plus de grosses pilules dans la plaque")
        XCTAssertTrue(row.contains(".padding(.leading, MeeshySpacing.mdPlus)"), "les mots aux marges de la bande des sous-titres")
    }

    /// #24255 — Audio et Vidéo, à la taille du bouton Journal.
    func test_recordingChoiceChips_areTheSizeOfTheJournalButton() throws {
        let controls = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallRecordingControls.swift"))
        let chip = try XCTUnwrap(DeclarationBodyScanner.body(containing: "struct CallRecordingChoiceChip", in: controls))
        XCTAssertTrue(chip.contains(".frame(height: CallJournalButtonMetrics.visualHeight)"))
        XCTAssertTrue(chip.contains(".padding(.vertical, CallJournalButtonMetrics.touchOutset)"))
        XCTAssertFalse(chip.contains("maxWidth: .infinity"))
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
