import XCTest
import SwiftUI
@testable import Meeshy

/// #21961 — le micro MAINTENU enregistre : relâcher envoie, glisser à gauche
/// annule, glisser vers le haut verrouille. La loi est une machine à états pure
/// pilotée par les translations du doigt ; la barre ne fait que jouer ses effets.
final class ComposerRecordingGestureTests: XCTestCase {

    private static let start = Date(timeIntervalSinceReferenceDate: 1_000)
    private static let barPath = "Meeshy/Features/Main/Components/UniversalComposerBar+Recording.swift"
    private static let layoutPath = "Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift"
    private static let holdPath = "Meeshy/Features/Main/Components/ComposerRecordingHold.swift"
    private static let platePath = "Meeshy/Features/Main/Components/ComposerRecordingPlate.swift"

    private func held() -> (RecordingGestureTrack, RecordingGestureEffect?) {
        var track = RecordingGestureTrack()
        let effect = track.press(at: Self.start)
        return (track, effect)
    }

    // MARK: - Appuyer

    func test_press_fromIdle_holdsAndStartsTheRecording() {
        let (track, effect) = held()
        XCTAssertEqual(track.phase, .holding)
        XCTAssertEqual(effect, .start)
        XCTAssertTrue(track.isFingerDown)
    }

    // MARK: - Relâcher

    func test_release_whileHolding_afterTheMinimumHold_sends() {
        var (track, _) = held()
        let effect = track.release(at: Self.start.addingTimeInterval(2))
        XCTAssertEqual(track.phase, .sent)
        XCTAssertEqual(effect, .send)
        XCTAssertFalse(track.isFingerDown)
    }

    func test_release_beforeTheMinimumHold_isATap_andKeepsRecordingHandsFree() {
        var (track, _) = held()
        let effect = track.release(at: Self.start.addingTimeInterval(RecordingGestureTrack.minimumHold / 2))
        XCTAssertEqual(track.phase, .locked, "un toucher bref garde la prise ouverte, mains libres")
        XCTAssertEqual(effect, .lock)
    }

    // MARK: - Glisser à gauche

    func test_drag_leftPastTheThreshold_cancels() {
        var (track, _) = held()
        let effect = track.drag(CGSize(width: -RecordingGestureTrack.cancelDistance - 1, height: 0))
        XCTAssertEqual(track.phase, .cancelled)
        XCTAssertEqual(effect, .cancel)
    }

    func test_drag_leftShortOfTheThreshold_keepsHolding_andFollowsTheFinger() {
        var (track, _) = held()
        let effect = track.drag(CGSize(width: -RecordingGestureTrack.cancelDistance / 2, height: 0))
        XCTAssertEqual(track.phase, .holding)
        XCTAssertNil(effect)
        XCTAssertEqual(track.cancelProgress, 0.5, accuracy: 0.0001)
    }

    func test_cancelled_releaseSendsNothing_andReturnsToIdle() {
        var (track, _) = held()
        _ = track.drag(CGSize(width: -200, height: 0))
        let effect = track.release(at: Self.start.addingTimeInterval(3))
        XCTAssertNil(effect, "après l'annulation, relâcher n'envoie rien")
        XCTAssertEqual(track.phase, .idle)
    }

    func test_cancelled_dragBackRight_doesNotResurrectTheRecording() {
        var (track, _) = held()
        _ = track.drag(CGSize(width: -200, height: 0))
        let effect = track.drag(.zero)
        XCTAssertNil(effect)
        XCTAssertEqual(track.phase, .cancelled)
    }

    // MARK: - Glisser vers le haut

    func test_drag_upPastTheThreshold_locks() {
        var (track, _) = held()
        let effect = track.drag(CGSize(width: 0, height: -RecordingGestureTrack.lockDistance - 1))
        XCTAssertEqual(track.phase, .locked)
        XCTAssertEqual(effect, .lock)
    }

    func test_locked_releaseKeepsRecording_andSendsNothing() {
        var (track, _) = held()
        _ = track.drag(CGSize(width: 0, height: -200))
        let effect = track.release(at: Self.start.addingTimeInterval(4))
        XCTAssertNil(effect)
        XCTAssertEqual(track.phase, .locked)
    }

    func test_locked_laterLeftDrag_doesNotCancel() {
        var (track, _) = held()
        _ = track.drag(CGSize(width: 0, height: -200))
        XCTAssertNil(track.drag(CGSize(width: -300, height: -200)))
        XCTAssertEqual(track.phase, .locked)
    }

    // MARK: - Interruption et fin de prise

    func test_interruption_whileHolding_locksInsteadOfLosingTheTake() {
        var (track, _) = held()
        let effect = track.interrupt()
        XCTAssertEqual(track.phase, .locked)
        XCTAssertEqual(effect, .lock)
        XCTAssertFalse(track.isFingerDown)
    }

    func test_recordingEnded_afterTheRelease_resetsToIdle() {
        var (track, _) = held()
        _ = track.drag(CGSize(width: 0, height: -200))
        _ = track.release(at: Self.start.addingTimeInterval(5))
        track.recordingEnded()
        XCTAssertEqual(track, RecordingGestureTrack())
        XCTAssertEqual(track.cancelProgress, 0)
    }

    func test_recordingEnded_underAHeldFinger_releaseSendsNothing() {
        var (track, _) = held()
        track.recordingEnded()
        XCTAssertTrue(track.isFingerDown, "le doigt posé reste suivi : il ne relance pas de prise")
        XCTAssertNil(track.drag(CGSize(width: -200, height: 0)))
        XCTAssertNil(track.release(at: Self.start.addingTimeInterval(3)), "la prise close au plafond n'est pas envoyée une seconde fois")
        XCTAssertEqual(track.phase, .idle)
    }

    // MARK: - Montage

    func test_mic_isAHoldGesture_notASimpleButton() throws {
        let bar = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.barPath))
        let layout = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.layoutPath))
        let hold = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.holdPath))
        XCTAssertTrue(bar.contains("ComposerMicHoldDoor("), "le micro de la barre est la porte du maintien")
        XCTAssertFalse(bar.contains("startRecording()\n                } label:"), "le micro n'est plus un simple bouton")
        XCTAssertTrue(layout.contains(".modifier(ComposerRecordingHoldArea("), "la zone de maintien enveloppe la rangée ET la plaque")
        XCTAssertTrue(hold.contains("RecordingGestureTrack"), "la zone joue la machine du maintien")
        XCTAssertTrue(hold.contains("DragGesture(minimumDistance: 0, coordinateSpace: .global)"),
                      "le doigt se lit à l'écran : la plaque qui grandit sous lui ne mange pas la translation du verrou")
        XCTAssertTrue(hold.contains("proxy.frame(in: .global)"), "le micro se mesure dans le même espace que le doigt")
        XCTAssertTrue(hold.contains(".accessibilityAction"), "le lecteur d'écran démarre une prise mains libres")
    }

    func test_plate_saysLockedAndHowToHold_andNamesItsOutcomes() throws {
        let plate = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.platePath))
        for key in ["composer.recording.locked", "composer.recording.holdHint",
                    "composer.recording.cancel.short", "composer.recording.keep"] {
            XCTAssertTrue(plate.contains(key), "la plaque porte « \(key) »")
        }
        XCTAssertTrue(plate.contains("MeeshyButton("), "Annuler et Garder sont des boutons libellés du kit")
    }
}
