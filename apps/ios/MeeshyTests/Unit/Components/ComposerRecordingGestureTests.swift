import XCTest
import SwiftUI
@testable import Meeshy

/// #21961 — le micro MAINTENU enregistre : relâcher envoie, glisser à gauche
/// annule, glisser vers le haut verrouille. La loi est une machine à états pure
/// pilotée par les translations du doigt ; la barre ne fait que jouer ses effets.
final class ComposerRecordingGestureTests: XCTestCase {

    private static let barPath = "Meeshy/Features/Main/Components/UniversalComposerBar+Recording.swift"
    private static let layoutPath = "Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift"
    private static let holdPath = "Meeshy/Features/Main/Components/ComposerRecordingHold.swift"
    private static let bandPath = "Meeshy/Features/Main/Components/ComposerVoiceBand.swift"

    private func held() -> (RecordingGestureTrack, RecordingGestureEffect?) {
        var track = RecordingGestureTrack()
        let effect = track.press()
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
        let effect = track.release(recorded: 2)
        XCTAssertEqual(track.phase, .sent)
        XCTAssertEqual(effect, .send)
        XCTAssertFalse(track.isFingerDown)
    }

    func test_release_beforeTheMinimumHold_isATap_andKeepsRecordingHandsFree() {
        var (track, _) = held()
        let effect = track.release(recorded: RecordingGestureTrack.minimumHold / 2)
        XCTAssertEqual(track.phase, .locked, "un toucher bref garde la prise ouverte, mains libres")
        XCTAssertEqual(effect, .lock)
    }

    /// Sur un iPhone réel, `record()` met jusqu'à 1,5 s à démarrer (#18489) :
    /// le doigt a tenu une seconde, le micro n'a encore rien pris. L'hôte jette
    /// une prise trop courte en silence ; la barre ne l'envoie donc pas, elle
    /// la garde ouverte, mains libres, et la plaque le dit.
    func test_release_afterALongHold_whoseRecorderStartedLate_keepsTheTakeInsteadOfSendingNothing() {
        var (track, _) = held()
        let effect = track.release(recorded: RecordingGestureTrack.minimumHold - 0.2)
        XCTAssertEqual(effect, .lock, "relâcher n'envoie que ce que le micro a vraiment enregistré")
        XCTAssertEqual(track.phase, .locked)
        XCTAssertFalse(track.isFingerDown)
    }

    func test_release_exactlyAtTheMinimum_sends_likeThePlateSendButton() {
        var (track, _) = held()
        XCTAssertEqual(track.release(recorded: UniversalComposerBar.minimumSendableDuration), .send)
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
        let effect = track.release(recorded: 3)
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

    // MARK: - Le doigt se suit vers le verrou (#21963)

    func test_lockProgress_followsTheFingerUp_asAFraction() {
        var (track, _) = held()
        _ = track.drag(CGSize(width: 0, height: -RecordingGestureTrack.lockDistance / 2))
        XCTAssertEqual(track.lockProgress, 0.5, accuracy: 0.0001)
        _ = track.drag(CGSize(width: 0, height: 30))
        XCTAssertEqual(track.lockProgress, 0, "vers le bas, le verrou ne s'approche pas")
    }

    func test_release_shortOfEveryThreshold_returnsBothProgressesToZero() {
        var (track, _) = held()
        _ = track.drag(CGSize(width: -RecordingGestureTrack.cancelDistance / 2,
                              height: -RecordingGestureTrack.lockDistance / 2))
        _ = track.release(recorded: 0.1)
        XCTAssertEqual(track.cancelProgress, 0)
        XCTAssertEqual(track.lockProgress, 0)
    }

    /// #24360 — la bande lit le doigt : point rouge tant qu'il tient, ■ mains libres, et elle pâlit vers l'annulation.
    func test_band_readsTheFinger_andFadesTowardTheCancel() throws {
        let band = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.bandPath))
        XCTAssertTrue(band.contains("ComposerVoiceBandLaw.mark(fingerDown: hold.isFingerDown, phase: hold.phase)"),
                      "le point rouge et le ■ se lisent sur le doigt posé, par la loi")
        XCTAssertTrue(band.contains("hold.cancelProgress"), "glisser hors du micro fait pâlir l'onde avant d'annuler")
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
        let effect = track.release(recorded: 4)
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
        _ = track.release(recorded: 5)
        track.recordingEnded()
        XCTAssertEqual(track, RecordingGestureTrack())
        XCTAssertEqual(track.cancelProgress, 0)
    }

    func test_recordingEnded_underAHeldFinger_releaseSendsNothing() {
        var (track, _) = held()
        track.recordingEnded()
        XCTAssertTrue(track.isFingerDown, "le doigt posé reste suivi : il ne relance pas de prise")
        XCTAssertNil(track.drag(CGSize(width: -200, height: 0)))
        XCTAssertNil(track.release(recorded: 3), "la prise close au plafond n'est pas envoyée une seconde fois")
        XCTAssertEqual(track.phase, .idle)
    }

    // MARK: - Montage

    func test_mic_isAHoldGesture_notASimpleButton() throws {
        let bar = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.barPath))
        let layout = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.layoutPath))
        let hold = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.holdPath))
        XCTAssertTrue(bar.contains("ComposerMicHoldDoor("), "le micro de la barre est la porte du maintien")
        XCTAssertFalse(bar.contains("Image(systemName: \"mic.fill\")"), "le micro n'est plus un bouton de la barre : sa seule vue est la porte du maintien")
        XCTAssertTrue(layout.contains(".modifier(ComposerRecordingHoldArea("), "la zone de maintien enveloppe la rangée ET la plaque")
        XCTAssertTrue(hold.contains("RecordingGestureTrack"), "la zone joue la machine du maintien")
        XCTAssertTrue(hold.contains("DragGesture(minimumDistance: 0, coordinateSpace: .global)"),
                      "le doigt se lit à l'écran : la plaque qui grandit sous lui ne mange pas la translation du verrou")
        XCTAssertTrue(hold.contains("proxy.frame(in: .global)"), "le micro se mesure dans le même espace que le doigt")
        XCTAssertTrue(hold.contains(".accessibilityAction"), "le lecteur d'écran démarre une prise mains libres")
    }

    /// #24360 — l'ancien bloc « Garder · corbeille » disparaît (I10) : le ■ se nomme, l'issue est dite.
    func test_band_namesItsStop_andTheOldPlateIsGone() throws {
        let band = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.bandPath))
        XCTAssertTrue(band.contains("composer.recording.stop\""), "le ■ se nomme au lecteur d'écran")
        XCTAssertTrue(band.contains("composer.recording.stopAndAttach.hint"), "le ■ dit qu'il joint l'audio au message")
        for gone in ["composer.recording.keep", "composer.recording.holdHint", "composer.recording.locked"] {
            XCTAssertFalse(band.contains(gone), "« \(gone) » appartenait à la plaque retirée")
        }
    }

    func test_micDoor_neverTellsVoiceOverToHold_itStartsAHandsFreeTake() throws {
        let hold = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.holdPath))
        XCTAssertTrue(hold.contains("composer.a11y.startRecording\""), "la porte se nomme au lecteur d'écran")
        XCTAssertFalse(hold.contains("composer.a11y.startRecording.hint"),
                       "VoiceOver active la porte comme un bouton : lui dire « maintenez, relâchez » décrit un geste qu'il ne fait pas")
    }

    func test_band_offsetsAreTypedCGFloat_soXcode26ResolvesTheirOperators() throws {
        let band = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.bandPath))
        XCTAssertFalse(band.contains("? 0 : -"), "un moins unaire dans un ternaire à littéral est ambigu sous Xcode 26")
        XCTAssertFalse(band.contains("? 0 : (1 -"), "même forme : le décalage se type avant le ternaire")
    }
}
