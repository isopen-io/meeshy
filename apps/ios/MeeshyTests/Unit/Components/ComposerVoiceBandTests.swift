import XCTest
import SwiftUI
@testable import Meeshy

/// #24360 — le vocal vit dans la BANDE au-dessus du champ (planche, § I) : une onde en miroir tracée
/// en UN chemin autour du compteur, un point rouge tant que le doigt tient, un ■ mains libres qui joint
/// l'audio. La ligne reste : × annule, on écrit, Envoyer emporte tout.
@MainActor
final class ComposerVoiceBandTests: XCTestCase {

    private static let bandPath = "Meeshy/Features/Main/Components/ComposerVoiceBand.swift"
    private static let barPath = "Meeshy/Features/Main/Components/UniversalComposerBar.swift"
    private static let sendPath = "Meeshy/Features/Main/Components/UniversalComposerBar+Send.swift"
    private static let oneLinePath = "Meeshy/Features/Main/Components/UniversalComposerBar+OneLine.swift"
    private static let hostPath = "Meeshy/Features/Main/Views/ConversationView+Composer.swift"

    // MARK: - Loi de l'onde

    func test_barCount_zeroWidth_keepsOneBar() {
        XCTAssertEqual(ComposerRecordingWaveLaw.barCount(width: 0), 1)
        XCTAssertEqual(ComposerRecordingWaveLaw.barCount(width: -40), 1)
    }

    func test_barCount_fillsTheWidthWithoutOverflowing() {
        let step = ComposerRecordingWaveLaw.barWidth + ComposerRecordingWaveLaw.barSpacing
        let count = ComposerRecordingWaveLaw.barCount(width: 330)
        let used = CGFloat(count) * step - ComposerRecordingWaveLaw.barSpacing
        XCTAssertLessThanOrEqual(used, 330)
        XCTAssertGreaterThan(used + step, 330, "une barre de plus déborderait, une de moins laisserait un vide")
    }

    func test_level_betweenTwoSamples_isTheirInterpolation() {
        XCTAssertEqual(ComposerRecordingWaveLaw.level(at: 1, barCount: 3, levels: [0, 1]), 0.5, accuracy: 0.0001)
        XCTAssertEqual(ComposerRecordingWaveLaw.level(at: 1, barCount: 5, levels: [0.2, 0.6]), 0.3, accuracy: 0.0001)
    }

    func test_level_atTheEnds_isTheFirstAndLastSample() {
        XCTAssertEqual(ComposerRecordingWaveLaw.level(at: 0, barCount: 9, levels: [0.1, 0.9, 0.4]), 0.1, accuracy: 0.0001)
        XCTAssertEqual(ComposerRecordingWaveLaw.level(at: 8, barCount: 9, levels: [0.1, 0.9, 0.4]), 0.4, accuracy: 0.0001)
    }

    func test_level_withoutSamples_isZero_andOneSampleFillsEveryBar() {
        XCTAssertEqual(ComposerRecordingWaveLaw.level(at: 3, barCount: 8, levels: []), 0)
        XCTAssertEqual(ComposerRecordingWaveLaw.level(at: 3, barCount: 8, levels: [0.7]), 0.7, accuracy: 0.0001)
    }

    func test_level_staysInTheUnitRange_evenWhenASpringOvershoots() {
        XCTAssertEqual(ComposerRecordingWaveLaw.level(at: 0, barCount: 2, levels: [-0.4, 1.6]), 0)
        XCTAssertEqual(ComposerRecordingWaveLaw.level(at: 1, barCount: 2, levels: [-0.4, 1.6]), 1)
    }

    func test_barHeight_goesFromTheFloorToTheFullHeight() {
        let floor = ComposerRecordingWaveLaw.floorHeight
        XCTAssertEqual(ComposerRecordingWaveLaw.barHeight(level: 0, maxHeight: 72), floor)
        XCTAssertEqual(ComposerRecordingWaveLaw.barHeight(level: 1, maxHeight: 72), 72)
        XCTAssertEqual(ComposerRecordingWaveLaw.barHeight(level: 0.5, maxHeight: 72), floor + (72 - floor) / 2, accuracy: 0.0001)
    }

    func test_barHeight_inAPlateShorterThanTheFloor_neverExceedsIt() {
        XCTAssertEqual(ComposerRecordingWaveLaw.barHeight(level: 1, maxHeight: 2), 2)
    }

    // MARK: - Vecteur animable

    func test_waveLevels_addition_padsTheShorterVector() {
        let sum = ComposerWaveLevels([1, 2]) + ComposerWaveLevels([1])
        XCTAssertEqual(sum, ComposerWaveLevels([2, 2]))
        XCTAssertEqual(ComposerWaveLevels([1, 2]) - ComposerWaveLevels([1, 2, 3]), ComposerWaveLevels([0, 0, -3]))
    }

    func test_waveLevels_scaleAndMagnitude() {
        var levels = ComposerWaveLevels([2, 4])
        levels.scale(by: 0.5)
        XCTAssertEqual(levels, ComposerWaveLevels([1, 2]))
        XCTAssertEqual(levels.magnitudeSquared, 5, accuracy: 0.0001)
        XCTAssertEqual(ComposerWaveLevels.zero + levels, levels)
    }

    // MARK: - Loi de la bande (I1, I2, I11)

    func test_mark_fingerHoldingTheMic_isTheRedDot() {
        XCTAssertEqual(ComposerVoiceBandLaw.mark(fingerDown: true, phase: .holding), .dot)
    }

    func test_mark_handsFreeTake_isTheStop() {
        XCTAssertEqual(ComposerVoiceBandLaw.mark(fingerDown: false, phase: .idle), .stop, "un toucher démarre une prise mains libres")
        XCTAssertEqual(ComposerVoiceBandLaw.mark(fingerDown: false, phase: .locked), .stop)
        XCTAssertEqual(ComposerVoiceBandLaw.mark(fingerDown: true, phase: .locked), .stop, "verrouillée, la prise n'attend plus le relâcher")
    }

    func test_mirrored_newestTouchesTheCounterOnBothSides() {
        let wave = ComposerVoiceBandLaw.mirrored([0.1, 0.5, 0.9])
        XCTAssertEqual(wave.leading, [0.1, 0.5, 0.9])
        XCTAssertEqual(wave.trailing, [0.9, 0.5, 0.1])
        XCTAssertEqual(wave.leading.last, wave.trailing.first, "les deux moitiés se rejoignent au compteur")
    }

    func test_levels_reduceMotion_isTheStillProfile_evenWithALiveMic() {
        XCTAssertEqual(ComposerVoiceBandLaw.levels([0.3, 0.9], reduceMotion: true), ComposerVoiceBandLaw.stillProfile)
    }

    func test_levels_liveMic_isRead_andAMissingMicKeepsTheStillProfile() {
        XCTAssertEqual(ComposerVoiceBandLaw.levels([0.3, 0.9], reduceMotion: false), [0.3, 0.9])
        XCTAssertEqual(ComposerVoiceBandLaw.levels(nil, reduceMotion: false), ComposerVoiceBandLaw.stillProfile)
        XCTAssertEqual(ComposerVoiceBandLaw.levels([], reduceMotion: false), ComposerVoiceBandLaw.stillProfile)
    }

    func test_outlasts_isTheSameMinimumAsTheRelease() {
        XCTAssertFalse(ComposerVoiceBandLaw.outlasts(duration: RecordingGestureTrack.minimumHold - 0.01))
        XCTAssertTrue(ComposerVoiceBandLaw.outlasts(duration: RecordingGestureTrack.minimumHold))
    }

    func test_band_isATapTargetHigh() {
        XCTAssertGreaterThanOrEqual(ComposerVoiceBandLaw.height, 44)
    }

    // MARK: - La ligne pendant la prise (I3–I6)

    func test_plus_becomesCancel_onlyDuringATake() {
        XCTAssertTrue(ComposerVoiceBandLaw.plusCancels(recording: true))
        XCTAssertFalse(ComposerVoiceBandLaw.plusCancels(recording: false))
    }

    func test_send_duringATake_needsTextOrAnImage() {
        XCTAssertFalse(ComposerVoiceBandLaw.sendsWhileRecording(hasText: false, pieces: 0), "la prise seule part au relâcher ou au ■")
        XCTAssertTrue(ComposerVoiceBandLaw.sendsWhileRecording(hasText: true, pieces: 0))
        XCTAssertTrue(ComposerVoiceBandLaw.sendsWhileRecording(hasText: false, pieces: 1))
    }

    func test_photoDoor_duringATake_isTheLibrary_sinceTheCameraWouldTakeTheMic() {
        XCTAssertEqual(ComposerVoiceBandLaw.photoDoor(recording: true), .library)
        XCTAssertEqual(ComposerVoiceBandLaw.photoDoor(recording: false), .camera)
    }

    func test_placement_duringATake_keepsThePhotoDoor_andTheMicLeavesTheField() {
        let placement = ComposerOneLineLayout.placement(.init(fieldFocused: true, recording: true))
        XCTAssertFalse(placement.mic, "le micro quitte le champ (I2)")
        XCTAssertEqual(placement.fieldEnd, .photo, "la photo reste au bout du champ, même au focus (I5)")
    }

    func test_placement_afterTheStop_withText_micStaysAway() {
        let placement = ComposerOneLineLayout.placement(.init(audioAttached: true, hasText: true))
        XCTAssertFalse(placement.mic, "un message porte un seul vocal (I9)")
        XCTAssertTrue(ComposerOneLineLayout.placement(.init(audioAttached: true, hasText: false)).mic)
    }

    // MARK: - Montage

    func test_band_drawsItsMirrorInOneShape_aroundTheTimer() throws {
        let band = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.bandPath))
        XCTAssertTrue(band.contains("ComposerRecordingWaveShape("), "l'onde est UNE forme animable, pas un rectangle par barre")
        XCTAssertTrue(band.contains("ComposerVoiceBandLaw.mirrored("), "l'onde est en miroir autour du compteur")
        XCTAssertTrue(band.contains("ComposerRecordingTimer("), "le compteur est au centre")
    }

    func test_bar_sendsTheTakeWithItsText_andRefusesUnderTheMinimum() throws {
        let send = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.sendPath))
        XCTAssertTrue(send.contains("ComposerVoiceBandLaw.outlasts(duration: effectiveDuration) ? sendRecording() : HapticFeedback.error()"),
                      "Envoyer ou Retour pendant la prise emporte tout, ou rien sous le minimum (I8, I11)")
        let recording = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/UniversalComposerBar+Recording.swift"))
        XCTAssertTrue(recording.contains("textBinding?.wrappedValue = text\n        onSendRecording()"),
                      "le texte rejoint l'hôte AVANT l'envoi du vocal : ils partent ensemble")
        XCTAssertTrue(recording.contains("composer.recording.placeholder"), "le champ dit « Écrire… » pendant la prise (I4)")
    }

    func test_conversation_tellsTheBarItHoldsAVoice() throws {
        let host = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.hostPath))
        XCTAssertTrue(host.contains("hostHoldsVoice: composerState.pendingAttachments.contains { $0.type == .audio }"))
        let oneLine = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.oneLinePath))
        XCTAssertTrue(oneLine.contains("audioAttached: hostHoldsVoice ||"), "le vocal de la zone de l'hôte compte pour I9")
    }

    /// I8 — le texte écrit pendant la prise part AVEC le vocal, chez chaque hôte qui l'envoie.
    func test_everyHost_sendsTheWrittenTextWithTheTake() throws {
        let hosts = [
            ("Meeshy/Features/Main/Views/FeedCommentsSheet+Composer.swift", "submitComment(text: composerText"),
            ("Meeshy/Features/Main/Views/PostDetailView+CommentComposer.swift", "submitComment(text: composerText"),
            ("Meeshy/Features/Stories/Views/StoryViewerView+CanvasComposerBar.swift", "submitStoryComment(text: commentText)"),
        ]
        for (path, send) in hosts {
            let host = AppSourceGuard.stripComments(try AppSourceGuard.unit(path))
            XCTAssertTrue(host.contains(send), "\(path) : le vocal part sans le texte écrit pendant la prise")
        }
    }
}
