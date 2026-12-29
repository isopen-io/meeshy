import XCTest
import SwiftUI
import MeeshyUI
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
    private static let capsulePath = "Meeshy/Features/Main/Components/ComposerHoldCapsule.swift"
    private static let ringPath = "Meeshy/Features/Main/Components/ComposerCountdownRing.swift"
    private static let layoutPath = "Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift"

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

    // MARK: - La ligne pendant la prise (I5, I6)

    /// #24927 — Envoyer paraît pendant toute la prise, sans attendre un texte ni une image.
    func test_send_showsDuringAnyTake() {
        XCTAssertTrue(ComposerVoiceBandLaw.sendsWhileRecording(recording: true))
        XCTAssertFalse(ComposerVoiceBandLaw.sendsWhileRecording(recording: false))
    }

    /// #24927 — clavier logiciel à l'écran, Envoyer reste pendant la prise : Retour n'est pas le seul chemin.
    func test_send_staysOverTheKeyboard_duringATake() {
        XCTAssertEqual(ComposerSendVisibility.visible([.send], softwareKeyboardShown: true, hasSticker: true, recording: true), [.send])
        XCTAssertEqual(ComposerSendVisibility.visible([.send], softwareKeyboardShown: false, recording: true), [.send])
        XCTAssertEqual(ComposerSendVisibility.visible([.send], softwareKeyboardShown: true, hasSticker: true), [.sticker])
    }

    func test_photoDoor_duringATake_isTheLibrary_sinceTheCameraWouldTakeTheMic() {
        XCTAssertEqual(ComposerVoiceBandLaw.photoDoor(recording: true), .library)
        XCTAssertEqual(ComposerVoiceBandLaw.photoDoor(recording: false), .camera)
    }

    func test_placement_duringATake_keepsThePhotoDoor_andTheMicLeavesTheField() {
        let placement = ComposerOneLineLayout.placement(.init(fieldFocused: true, recording: true))
        XCTAssertFalse(placement.mic, "le micro quitte le champ (I2)")
        XCTAssertTrue(placement.camera, "la photo reste à côté du champ, même au focus (I5, #25386)")
    }

    func test_placement_afterTheStop_withText_micStaysAway() {
        let placement = ComposerOneLineLayout.placement(.init(audioAttached: true, hasText: true))
        XCTAssertFalse(placement.mic, "un message porte un seul vocal (I9)")
        XCTAssertTrue(ComposerOneLineLayout.placement(.init(audioAttached: true, hasText: false)).mic)
    }

    // MARK: - La capsule du maintien (#24624)

    private func holding(at startX: CGFloat = 80, row: ClosedRange<CGFloat> = 0...390) -> RecordingGestureTrack {
        var track = RecordingGestureTrack()
        _ = track.press(at: startX, rowSpan: row)
        return track
    }

    func test_capsule_livesOnlyWhileTheFingerHolds() {
        XCTAssertFalse(ComposerHoldCapsuleLaw.morphs(RecordingGestureTrack()), "au repos, la rangée")
        var track = holding()
        XCTAssertTrue(ComposerHoldCapsuleLaw.morphs(track), "le doigt tient : la longue capsule")
        _ = track.drag(CGSize(width: 0, height: -200))
        XCTAssertFalse(ComposerHoldCapsuleLaw.morphs(track), "verrouillée, mains libres : la rangée revient")
        var released = holding()
        _ = released.release(recorded: 2)
        XCTAssertFalse(ComposerHoldCapsuleLaw.morphs(released), "relâchée, envoyée : la rangée revient")
        var cancelled = holding()
        _ = cancelled.drag(CGSize(width: 400, height: 0))
        XCTAssertFalse(ComposerHoldCapsuleLaw.morphs(cancelled), "annulée au bord droit : la rangée revient")
    }

    func test_glow_sitsUnderTheFinger_clampedToTheCapsule() {
        XCTAssertEqual(ComposerHoldCapsuleLaw.glowCentre(fingerX: 210, capsule: 10...410), 0.5, accuracy: 0.0001)
        XCTAssertEqual(ComposerHoldCapsuleLaw.glowCentre(fingerX: -50, capsule: 10...410), 0)
        XCTAssertEqual(ComposerHoldCapsuleLaw.glowCentre(fingerX: 900, capsule: 10...410), 1)
        XCTAssertEqual(ComposerHoldCapsuleLaw.glowCentre(fingerX: 40, capsule: 0...0), 0.5, "une capsule pas encore mesurée scintille au centre")
    }

    func test_glow_followsTheDrag() {
        var track = holding()
        _ = track.drag(CGSize(width: 115, height: 0))
        XCTAssertEqual(ComposerHoldCapsuleLaw.glowCentre(fingerX: track.fingerX, capsule: 0...390), 195.0 / 390, accuracy: 0.0001)
    }

    func test_capsule_growsFromWhereTheFingerLanded() {
        let anchor = ComposerHoldCapsuleLaw.anchor(startX: 78, rowSpan: 0...390)
        XCTAssertEqual(anchor.x, 0.2, accuracy: 0.0001)
        XCTAssertEqual(anchor.y, 0.5)
    }

    func test_cancelHint_turnsToTheTrash_nearTheEdge_andGrowsBoundedly() {
        XCTAssertEqual(ComposerHoldCapsuleLaw.hintSymbol(progress: 0), "xmark")
        XCTAssertEqual(ComposerHoldCapsuleLaw.hintSymbol(progress: ComposerHoldCapsuleLaw.armedProgress), "trash.fill")
        XCTAssertEqual(ComposerHoldCapsuleLaw.hintScale(progress: 0), 1)
        XCTAssertEqual(ComposerHoldCapsuleLaw.hintScale(progress: 1), 1.15, accuracy: 0.0001)
        XCTAssertEqual(ComposerHoldCapsuleLaw.hintScale(progress: 3), 1.15, accuracy: 0.0001)
    }

    func test_capsule_isOnePlate_overTheBandAndTheRow_namesItsHints_andOnlyFadesUnderReduceMotion() throws {
        let capsule = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.capsulePath))
        XCTAssertTrue(capsule.contains(".meeshyGlass(in: ComposerHoldCapsuleLaw.plate"), "la plaque est le verre du kit (#7884), d'une seule forme")
        XCTAssertFalse(capsule.contains("Capsule()"), "une plaque haute ne se taille pas en capsule : une seule forme, la plaque")
        XCTAssertTrue(capsule.contains("\"composer.recording.slideToCancel\""), "l'indice du bord droit est au catalogue")
        XCTAssertTrue(capsule.contains("guard !reduceMotion else { return .opacity }"), "sous « Réduire les animations », un fondu seul")
        XCTAssertTrue(capsule.contains("ComposerVoiceSpectrum("), "#24717 — le spectre vit DANS la plaque")
        XCTAssertTrue(capsule.contains("ComposerVoiceCounter("), "#24717 — « ● 0:04 » se pose par-dessus le spectre")
        XCTAssertTrue(capsule.contains("\"composer.recording.slideUpToKeep\""), "vers le haut pour garder, à gauche")
        XCTAssertTrue(capsule.contains("hold.lockProgress"), "l'indice du haut monte avec le doigt")
        XCTAssertTrue(capsule.contains("hold.cancelProgress"), "l'indice s'allume à mesure qu'on approche du bord")
        XCTAssertFalse(capsule.contains("HapticFeedback"), "une seule haptique, au franchissement, jouée par la zone de maintien")
        let layout = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.layoutPath))
        let band = try XCTUnwrap(layout.range(of: "if effectiveIsRecording { voiceBand }"))
        let rowPadding = try XCTUnwrap(layout.range(of: ".padding(.vertical, MeeshySpacing.smPlus)"))
        let morph = try XCTUnwrap(layout.range(of: ".modifier(holdCapsuleMorph)"))
        XCTAssertTrue(band.upperBound < morph.lowerBound && rowPadding.upperBound < morph.lowerBound,
                      "#24717 — la plaque couvre la colonne entière : la bande d'onde ET la rangée")
    }

    // MARK: - Le spectre d'un seul tenant (#24717)

    func test_spectrum_spansTheWholeWidth_newestUnderTheCounter_oldestAtBothEdges() {
        XCTAssertEqual(ComposerVoiceBandLaw.spanning([0.1, 0.5, 0.9]), [0.1, 0.5, 0.9, 0.9, 0.5, 0.1])
        XCTAssertEqual(ComposerVoiceBandLaw.spanning([]), [])
    }

    func test_capsule_waitsForTheTake_beforeCoveringTheBand() {
        let track = holding()
        XCTAssertFalse(ComposerHoldCapsuleLaw.morphs(track, recording: false), "sans prise, aucune onde à couvrir : la rangée reste")
        XCTAssertTrue(ComposerHoldCapsuleLaw.morphs(track, recording: true), "la prise commence : une seule plaque")
        XCTAssertFalse(ComposerHoldCapsuleLaw.morphs(RecordingGestureTrack(), recording: true), "mains libres : la bande et son ■")
    }

    func test_spectrum_isPaintedFromLowToHigh_likeTheTalkie() throws {
        XCTAssertEqual(VoiceSpectrumPalette.lowToHigh,
                       [MeeshyColors.orange500, MeeshyColors.amber500, MeeshyColors.info, MeeshyColors.blue500],
                       "orange au grave, ambre, bleu clair, bleu à l'aigu")
        let band = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.bandPath))
        let spectrum = try XCTUnwrap(band.range(of: "struct ComposerVoiceSpectrum: View {"))
        XCTAssertTrue(band[spectrum.upperBound...].contains("VoiceSpectrumPalette.gradient"), "le spectre du composer prend la palette du talkie")
        for path in ["Meeshy/Features/Talkie/TalkieSpectrumField.swift", "Meeshy/Features/Talkie/TalkieVoiceBubble.swift"] {
            let talkie = AppSourceGuard.stripComments(try AppSourceGuard.unit(path))
            XCTAssertFalse(talkie.contains("MeeshyColors.orange500, MeeshyColors.amber500"), "\(path) : une seule palette, jamais recopiée")
        }
    }

    // MARK: - Montage

    func test_band_drawsOneContinuousShape_underTheTimer() throws {
        let band = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.bandPath))
        XCTAssertTrue(band.contains("ComposerRecordingWaveShape("), "l'onde est UNE forme animable, pas un rectangle par barre")
        XCTAssertTrue(band.contains("ComposerVoiceBandLaw.spanning("), "#24717 — l'onde court d'un bord à l'autre, en miroir autour du centre")
        XCTAssertFalse(band.contains("waveHalf("), "#24717 — le compteur ne coupe plus l'onde en deux moitiés")
        XCTAssertTrue(band.contains("ComposerRecordingTimer("), "le compteur est au centre")
    }

    func test_counter_hasOneBlinkingDot() throws {
        let band = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.bandPath))
        XCTAssertTrue(band.contains("showsDot: false"), "le compteur ne porte pas un second point")
        XCTAssertTrue(band.contains(".repeatForever(autoreverses: true), value: dimmed)"), "le grand point rouge est celui qui clignote")
    }

    // MARK: - L'anneau du temps qui reste (#26781)

    func test_ring_readsTheSameLawAsTheCountdown() throws {
        XCTAssertEqual(try XCTUnwrap(ComposerCountdownRingLaw.progress(elapsed: 37.5, limit: 75)), 0.5, accuracy: 0.0001)
        XCTAssertEqual(try XCTUnwrap(ComposerCountdownRingLaw.progress(elapsed: 0, limit: 75)), 0)
        XCTAssertEqual(try XCTUnwrap(ComposerCountdownRingLaw.progress(elapsed: 90, limit: 75)), 1, "au plafond, l'anneau est plein")
    }

    func test_ring_withoutACeiling_doesNotExist() {
        XCTAssertNil(ComposerCountdownRingLaw.progress(elapsed: 30, limit: nil), "la voix d'un commentaire n'a pas de plafond")
        XCTAssertNil(ComposerCountdownRingLaw.progress(elapsed: 30, limit: 0))
    }

    func test_ring_warnsOnTheLastTenSeconds() {
        XCTAssertFalse(ComposerCountdownRingLaw.warns(elapsed: 64.9, limit: 75))
        XCTAssertTrue(ComposerCountdownRingLaw.warns(elapsed: 65, limit: 75))
        XCTAssertFalse(ComposerCountdownRingLaw.warns(elapsed: 7_200, limit: nil))
    }

    func test_ring_handsFree_hugsTheButton_andHeld_isALargerCircleAroundTheDot() {
        let button = ComposerCountdownRingLaw.diameter(.stop)
        let dot = ComposerCountdownRingLaw.diameter(.dot)
        XCTAssertGreaterThan(button - 2 * MeeshyProgressRingRecipe.strokeWidth(diameter: button), ComposerVoiceBandLaw.stopDiameter,
                             "le trait passe autour du ■, jamais dessus")
        XCTAssertGreaterThan(dot, button, "maintenu, le cercle est plus grand")
        XCTAssertLessThanOrEqual(dot, Double(ComposerVoiceBandLaw.height), "il tient dans la bande")
    }

    func test_ring_isTheKitOne_mountedOnceForBothMarks_andNoStraightBarIsLeft() throws {
        let ring = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.ringPath))
        XCTAssertTrue(ring.contains("MeeshyProgressRing("), "l'anneau est celui du kit (K09) : mouvement réduit et contraste y sont tenus")
        XCTAssertTrue(ring.contains("label: nil"), "le compteur dit déjà le temps qui reste : l'anneau se tait")
        XCTAssertTrue(ring.contains("MeeshyColors.warning"), "la fin proche garde sa couleur")
        let band = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.bandPath))
        XCTAssertEqual(band.components(separatedBy: "ComposerCountdownRing(").count - 1, 1, "un seul montage, dans le compteur")
        let recording = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/UniversalComposerBar+Recording.swift"))
        let capsule = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.capsulePath))
        for (name, source) in [("bande", band), ("plaque", capsule), ("minuteur", recording)] {
            XCTAssertFalse(source.contains("CaptureCountdown.fraction("), "\(name) : plus aucune barre droite du temps qui reste")
        }
        XCTAssertTrue(recording.contains("spokenValue"), "le lecteur d'écran entend toujours « encore N secondes »")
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
