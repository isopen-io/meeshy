import XCTest
@testable import Meeshy

/// #24192 — LA PLAQUE : un seul site pour les annonces et les demandes de l'appel. Elle naît de la barre du
/// bas, au-dessus des boutons ; une seule à la fois, les suivantes attendent leur tour. Une annonce part seule,
/// une demande attend sa réponse et passe devant les annonces qui patientent.
@MainActor
final class CallPlaqueQueueTests: XCTestCase {

    private func announcement(_ id: String, _ text: String = "Info") -> CallPlaque {
        CallPlaque(id: id, text: text, symbol: nil, kind: .announcement)
    }

    private func request(_ id: String) -> CallPlaque {
        CallPlaque(id: id, text: "Autoriser ?", symbol: nil, kind: .request(accept: "Autoriser", decline: "Refuser"))
    }

    func test_emptyQueue_showsNoPlaque() {
        XCTAssertNil(CallPlaqueQueue().current)
    }

    func test_onePlaqueAtATime_theNextWaitsItsTurn() {
        let queue = CallPlaqueQueue().enqueuing(announcement("a")).enqueuing(announcement("b"))
        XCTAssertEqual(queue.current?.id, "a")
        XCTAssertEqual(queue.dismissing(id: "a").current?.id, "b")
    }

    func test_samePlaqueTwice_isShownOnce_withTheLatestWords() {
        let queue = CallPlaqueQueue().enqueuing(announcement("a", "Un")).enqueuing(announcement("a", "Deux"))
        XCTAssertEqual(queue.count, 1)
        XCTAssertEqual(queue.current?.text, "Deux")
    }

    func test_aRequest_jumpsAheadOfWaitingAnnouncements_butNeverOverTheCurrentPlaque() {
        let queue = CallPlaqueQueue().enqueuing(announcement("a")).enqueuing(announcement("b")).enqueuing(request("r"))
        XCTAssertEqual(queue.current?.id, "a", "la plaque montrée n'est jamais chassée")
        XCTAssertEqual(queue.dismissing(id: "a").current?.id, "r")
    }

    func test_dismissingAnUnknownPlaque_changesNothing() {
        let queue = CallPlaqueQueue().enqueuing(announcement("a"))
        XCTAssertEqual(queue.dismissing(id: "z"), queue)
    }

    func test_anAnnouncementLeavesAlone_aRequestWaitsForItsAnswer() {
        XCTAssertEqual(announcement("a").autoDismissAfter, CallPlaque.announcementSeconds)
        XCTAssertNil(request("r").autoDismissAfter)
        XCTAssertGreaterThanOrEqual(CallPlaque.announcementSeconds, 3)
    }

    func test_theControlsNotice_isPostedAsAnAnnouncement() {
        let plaque = CallPlaque.notice(.removed(name: "Zoé"))
        XCTAssertEqual(plaque.kind, .announcement)
        XCTAssertFalse(plaque.text.isEmpty)
    }

    /// Le site unique : la pilule dessine la plaque au-dessus de ses boutons ; plus de pilule de mot de retour.
    func test_thePillDrawsThePlaque_andTheOldNoticePillIsGone() throws {
        let pill = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallView+Pill.swift"))
        XCTAssertTrue(pill.contains("CallPlaqueRow("))
        let controls = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallView+CallControls.swift"))
        XCTAssertFalse(controls.contains("CallControlsNoticePill("))
    }
}
