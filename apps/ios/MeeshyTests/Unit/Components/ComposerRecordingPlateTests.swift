import XCTest
import SwiftUI
@testable import Meeshy

/// #21961 — pendant une prise vocale, toute la plaque de la barre de saisie
/// devient l'enregistreur : une onde pleine largeur tracée en UN chemin, un
/// grand minuteur, et les trois issues (annuler, garder, envoyer).
final class ComposerRecordingPlateTests: XCTestCase {

    private static let platePath = "Meeshy/Features/Main/Components/ComposerRecordingPlate.swift"
    private static let barPath = "Meeshy/Features/Main/Components/UniversalComposerBar.swift"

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

    // MARK: - Montage

    func test_bar_mountsThePlate_andKeepsNoRecordingRowOfItsOwn() throws {
        let bar = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.barPath))
        XCTAssertTrue(bar.contains("ComposerRecordingPlate("), "la barre monte la plaque d'enregistrement")
        XCTAssertFalse(bar.contains("var recordingBar"), "l'ancienne capsule de 28 pt ne revient pas à côté de la plaque")
        XCTAssertFalse(bar.contains("func waveformStrip"), "l'onde vit dans la plaque, tracée en un chemin")
    }

    func test_plate_drawsItsWaveInOneShape_andKeepsItsThreeOutcomes() throws {
        let plate = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.platePath))
        XCTAssertTrue(plate.contains("ComposerRecordingWaveShape("), "l'onde est UNE forme animable, pas un rectangle par barre")
        for outcome in ["onCancel()", "onKeep()", "onSend()"] {
            XCTAssertTrue(plate.contains(outcome), "« \(outcome) » reste atteignable depuis la plaque")
        }
        XCTAssertTrue(plate.contains("isProminent: true"), "le minuteur de la plaque est le grand minuteur")
    }
}
