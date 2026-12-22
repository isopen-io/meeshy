import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// #25808 — la carte, la position partagée et « ensemble » disent l'issue d'un geste À CÔTÉ de lui, par des lois
/// pures : la note (son sens, sa durée), l'arrêt d'un partage (site unique de la feuille et du profil), le rappel du
/// talkie (site unique de la carte et de la fiche), la ligne qui attend, la précision écrite une seule fois, le bouton
/// du média « ensemble ».
@MainActor
final class CarteOutcomeNoteTests: XCTestCase {

    // MARK: - La note d'issue

    func test_note_sentAskOutcome_readsAsOkAndFadesQuickly() {
        let note = AnchoredOutcomeNote(LocationAskNote(text: "Demande envoyée", isSent: true))

        XCTAssertEqual(note.tone, .ok)
        XCTAssertEqual(note.kind, .ok)
        XCTAssertEqual(note.text, "Demande envoyée")
    }

    func test_note_refusedAskOutcome_readsAsWarningAndStaysLongerThanASuccess() {
        let refused = AnchoredOutcomeNote(LocationAskNote(text: "Déjà demandé", isSent: false))
        let sent = AnchoredOutcomeNote.sent("Demande envoyée")

        XCTAssertEqual(refused.tone, .failed)
        XCTAssertEqual(refused.kind, .warn)
        XCTAssertGreaterThan(refused.visibleSeconds, sent.visibleSeconds)
    }

    func test_note_hint_isTheShortestAndInformative() {
        let hint = AnchoredOutcomeNote.hint("Maintenir pour parler")

        XCTAssertEqual(hint.kind, .info)
        let tones: [AnchoredOutcomeNote] = [.sent("a"), .failed("b"), .notice("c")]
        XCTAssertTrue(tones.allSatisfy { $0.visibleSeconds > hint.visibleSeconds })
    }

    func test_note_eachTone_hasItsOwnGlyph() {
        let glyphs = [AnchoredOutcomeNote.sent("a"), .failed("a"), .hint("a"), .notice("a")].map(\.systemImage)

        XCTAssertEqual(Set(glyphs).count, glyphs.count)
    }

    // MARK: - La note reste dans sa fenêtre

    func test_shift_noteThatFitsAboveItsGesture_staysCentredOnIt() {
        XCTAssertEqual(AnchoredOutcomeNote.shift(center: 190, width: 240, windowWidth: 390, margin: 12), 0)
    }

    func test_shift_talkieInTheLastColumn_pullsTheNoteBackInsideTheRightMargin() {
        let shift = AnchoredOutcomeNote.shift(center: 330, width: 240, windowWidth: 390, margin: 12)

        XCTAssertEqual(330 + shift + 120, 390 - 12)
    }

    func test_shift_gestureAtTheLeadingEdge_pushesTheNoteInsideTheLeftMargin() {
        let shift = AnchoredOutcomeNote.shift(center: 40, width: 240, windowWidth: 390, margin: 12)

        XCTAssertEqual(40 + shift - 120, 12)
    }

    func test_shift_windowNarrowerThanTheNote_centresItInTheWindow() {
        XCTAssertEqual(AnchoredOutcomeNote.shift(center: 30, width: 240, windowWidth: 200, margin: 12), 70)
    }

    func test_shift_beforeAnyWindowMeasure_movesNothing() {
        XCTAssertEqual(AnchoredOutcomeNote.shift(center: 380, width: 240, windowWidth: 0, margin: 12), 0)
    }

    // MARK: - Arrêter de partager : un seul site, l'issue rendue à l'hôte

    func test_stopNote_acceptedStop_saysNothing() {
        XCTAssertNil(SharedLocationStop.note(for: nil))
    }

    func test_stopNote_pendingWithdrawal_isANoticeNotAFailure() {
        let note = SharedLocationStop.note(for: .withdrawalPending)

        XCTAssertEqual(note?.tone, .notice)
        XCTAssertEqual(note?.text, ShareLocationWording.problem(.withdrawalPending))
    }

    func test_stopNote_refusedStop_isAFailureWithTheProblemWords() {
        let note = SharedLocationStop.note(for: .refused(.offline))

        XCTAssertEqual(note?.tone, .failed)
        XCTAssertEqual(note?.text, ShareLocationWording.problem(.refused(.offline)))
    }

    // MARK: - Le rappel du talkie

    func test_talkieHint_simpleTap_showsTheHoldHint() {
        let note = TalkieTapHint.note(heldAt: nil, now: Date())

        XCTAssertEqual(note, AnchoredOutcomeNote.hint(ProfileTalkieWording.hold))
    }

    func test_talkieHint_releaseOfALongHold_showsNothing() {
        let now = Date()

        XCTAssertNil(TalkieTapHint.note(heldAt: now.addingTimeInterval(-0.1), now: now))
        XCTAssertNil(TalkieTapHint.note(heldAt: .distantFuture, now: now))
    }

    func test_talkieHint_tapLongAfterAHold_showsTheHintAgain() {
        let now = Date()

        XCTAssertNotNil(TalkieTapHint.note(heldAt: now.addingTimeInterval(-(TalkieLongHold.releaseWindow + 1)), now: now))
    }

    // MARK: - Seule la ligne qui s'arrête attend

    func test_isStopping_onlyTheTouchedRow_waits() {
        XCTAssertTrue(ShareMySeeing.isStopping("lea", busyId: "lea"))
        XCTAssertFalse(ShareMySeeing.isStopping("kwame", busyId: "lea"))
        XCTAssertFalse(ShareMySeeing.isStopping("lea", busyId: nil))
    }

    // MARK: - La précision s'écrit une seule fois

    func test_precisionPlacement_compact_writesItInTheHeader() {
        XCTAssertTrue(PersonLocationPrecisionPlacement.inHeader(isRegular: false))
    }

    func test_precisionPlacement_regular_leavesItToTheLegendOnly() {
        XCTAssertFalse(PersonLocationPrecisionPlacement.inHeader(isRegular: true))
    }

    // MARK: - « Ensemble » : le bouton du média porte son état

    func test_togetherMediaControl_loading_isAnIndeterminateDownload() {
        XCTAssertEqual(TogetherMediaControl.state(for: .loading), .downloading(progress: nil))
    }

    func test_togetherMediaControl_ready_isPlayable() {
        XCTAssertEqual(TogetherMediaControl.state(for: .ready), .ready)
        XCTAssertEqual(MeeshyMediaTransferRule.face(for: TogetherMediaControl.state(for: .ready), isPlayable: true,
                                                    isPlaying: false, caption: nil),
                       .play(caption: nil, isPlaying: false))
    }

    func test_togetherMediaControl_unavailable_offersARetry() {
        XCTAssertEqual(TogetherMediaControl.state(for: .unavailable), .failed)
        XCTAssertEqual(MeeshyMediaTransferRule.face(for: .failed, isPlayable: true, isPlaying: false, caption: nil),
                       .retry(caption: nil))
    }
}
