import XCTest
import SwiftUI
@testable import Meeshy

/// #21961, #24624 — le micro MAINTENU enregistre : relâcher envoie, glisser
/// jusqu'au bord DROIT de la rangée annule, glisser vers le haut verrouille. La loi est une machine à états pure
/// pilotée par les translations du doigt ; la barre ne fait que jouer ses effets.
final class ComposerRecordingGestureTests: XCTestCase {

    private static let barPath = "Meeshy/Features/Main/Components/UniversalComposerBar+OneLine.swift"
    private static let layoutPath = "Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift"
    private static let holdPath = "Meeshy/Features/Main/Components/ComposerRecordingHold.swift"
    private static let bandPath = "Meeshy/Features/Main/Components/ComposerVoiceBand.swift"

    /// Le micro au début du champ, la rangée d'un iPhone de 390 pt.
    private static let micX: CGFloat = 80
    private static let row: ClosedRange<CGFloat> = 0...390

    private func held(at startX: CGFloat = micX, row: ClosedRange<CGFloat> = row) -> (RecordingGestureTrack, RecordingGestureEffect?) {
        var track = RecordingGestureTrack()
        let effect = track.press(at: startX, rowSpan: row)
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

    // MARK: - Glisser jusqu'au bord droit (#24624)

    func test_cancelDistance_runsFromTheFingerToTheRowsRightEdge_lessTheInset() {
        let (track, _) = held()
        XCTAssertEqual(track.cancelDistance, 390 - RecordingGestureTrack.edgeInset - Self.micX, accuracy: 0.0001)
        let (wide, _) = held(at: 100, row: 0...1024)
        XCTAssertEqual(wide.cancelDistance, 1024 - RecordingGestureTrack.edgeInset - 100, accuracy: 0.0001,
                       "« tout à droite » se lit sur la largeur de la rangée, iPad compris")
    }

    func test_cancelDistance_fingerAlreadyNearTheEdge_keepsAMinimumSlide() {
        let (track, _) = held(at: 370)
        XCTAssertEqual(track.cancelDistance, RecordingGestureTrack.minimumCancelDistance)
        let (unmeasured, _) = held(at: 80, row: 0...0)
        XCTAssertEqual(unmeasured.cancelDistance, RecordingGestureTrack.minimumCancelDistance,
                       "une rangée pas encore mesurée n'annule pas au premier pixel")
    }

    func test_drag_rightToTheEdge_cancels() {
        var (track, _) = held()
        let effect = track.drag(CGSize(width: track.cancelDistance, height: 0))
        XCTAssertEqual(track.phase, .cancelled)
        XCTAssertEqual(effect, .cancel)
    }

    func test_drag_rightShortOfTheEdge_keepsHolding_andFollowsTheFinger() {
        var (track, _) = held()
        let half = track.cancelDistance / 2
        let effect = track.drag(CGSize(width: half, height: 0))
        XCTAssertEqual(track.phase, .holding)
        XCTAssertNil(effect)
        XCTAssertEqual(track.cancelProgress, 0.5, accuracy: 0.0001)
        XCTAssertEqual(track.fingerX, Self.micX + half, accuracy: 0.0001, "la capsule sait où scintiller")
    }

    func test_drag_left_noLongerCancels_andLeavesTheProgressAtZero() {
        var (track, _) = held()
        XCTAssertNil(track.drag(CGSize(width: -300, height: 0)), "glisser à gauche n'annule plus (#24624)")
        XCTAssertEqual(track.phase, .holding)
        XCTAssertEqual(track.cancelProgress, 0)
    }

    func test_release_beforeTheEdge_sends() {
        var (track, _) = held()
        _ = track.drag(CGSize(width: track.cancelDistance - 1, height: 0))
        XCTAssertEqual(track.release(recorded: 2), .send, "relâcher avant le bord envoie l'audio")
    }

    func test_cancelled_releaseSendsNothing_andReturnsToIdle() {
        var (track, _) = held()
        _ = track.drag(CGSize(width: 400, height: 0))
        let effect = track.release(recorded: 3)
        XCTAssertNil(effect, "après l'annulation, relâcher n'envoie rien")
        XCTAssertEqual(track.phase, .idle)
    }

    func test_cancelled_dragBackLeft_doesNotResurrectTheRecording() {
        var (track, _) = held()
        _ = track.drag(CGSize(width: 400, height: 0))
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
        _ = track.drag(CGSize(width: track.cancelDistance / 2,
                              height: -RecordingGestureTrack.lockDistance / 2))
        _ = track.release(recorded: 0.1)
        XCTAssertEqual(track.cancelProgress, 0)
        XCTAssertEqual(track.lockProgress, 0)
    }

    /// #24360, #24624, #24717 — la bande lit le doigt : point rouge pendant le maintien, ■ mains libres ; pendant le
    /// maintien, la plaque la couvre avec la rangée et porte elle-même le spectre et le compteur.
    func test_band_readsTheFinger_andLivesInTheHoldArea() throws {
        let band = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.bandPath))
        XCTAssertTrue(band.contains("ComposerVoiceBandLaw.mark(fingerDown: hold.isFingerDown, phase: hold.phase)"),
                      "le point rouge et le ■ se lisent sur le doigt posé, par la loi")
        XCTAssertFalse(band.contains("ComposerHoldCapsuleLaw.morphs(hold)"), "la bande ne décide pas seule de s'effacer : la plaque la couvre")
        let layout = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.layoutPath))
        let row = try XCTUnwrap(layout.range(of: "private var composerRow: some View {"))
        let area = try XCTUnwrap(layout.range(of: ".modifier(ComposerRecordingHoldArea("))
        let bandSite = try XCTUnwrap(layout.range(of: "if effectiveIsRecording { voiceBand }"))
        XCTAssertTrue(row.upperBound < bandSite.lowerBound && bandSite.lowerBound < area.lowerBound,
                      "la bande vit DANS la zone de maintien : sans elle, elle ne voit jamais le doigt")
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

    func test_locked_laterRightDrag_doesNotCancel() {
        var (track, _) = held()
        _ = track.drag(CGSize(width: 0, height: -200))
        XCTAssertNil(track.drag(CGSize(width: 400, height: -200)))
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
        XCTAssertNil(track.drag(CGSize(width: 400, height: 0)))
        XCTAssertNil(track.release(recorded: 3), "la prise close au plafond n'est pas envoyée une seconde fois")
        XCTAssertEqual(track.phase, .idle)
    }

    // MARK: - Montage

    func test_mic_isAHoldGesture_notASimpleButton() throws {
        let bar = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.barPath))
        let layout = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.layoutPath))
        let hold = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.holdPath))
        let field = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/ComposerFieldSideDoors.swift"))
        XCTAssertTrue(field.contains("ComposerMicHoldDoor("), "le micro de la barre, à côté du champ, est la porte du maintien (#25386)")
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
