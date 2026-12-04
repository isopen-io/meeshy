import XCTest
import SwiftUI
@testable import MeeshyUI

/// **L'avancement d'un son est un anneau autour de lecture / arrêt** (#21526,
/// directive porteur du 2026-12-04) : il part de midi, tourne dans le sens
/// horaire, et son pourcentage, posé à midi, ouvre le plein écran. La règle est
/// pure ; les vues la consomment.
final class AudioProgressRingRuleTests: XCTestCase {

    private let en = Locale(identifier: "en_US")
    private let fr = Locale(identifier: "fr_FR")

    // MARK: - L'angle

    func test_ringAngleDegrees_atZero_startsAtNoon() {
        XCTAssertEqual(AudioWaveformChipLaw.ringAngleDegrees(fraction: 0), -90, accuracy: 0.0001)
    }

    func test_ringAngleDegrees_advances_clockwiseByFractionOfTheCircle() {
        XCTAssertEqual(AudioWaveformChipLaw.ringAngleDegrees(fraction: 0.25), 0, accuracy: 0.0001)
        XCTAssertEqual(AudioWaveformChipLaw.ringAngleDegrees(fraction: 0.5), 90, accuracy: 0.0001)
        XCTAssertEqual(AudioWaveformChipLaw.ringAngleDegrees(fraction: 1), 270, accuracy: 0.0001)
    }

    func test_ringAngleDegrees_outOfBoundsOrNotANumber_staysOnTheCircle() {
        XCTAssertEqual(AudioWaveformChipLaw.ringAngleDegrees(fraction: -2), -90, accuracy: 0.0001)
        XCTAssertEqual(AudioWaveformChipLaw.ringAngleDegrees(fraction: 7), 270, accuracy: 0.0001)
        XCTAssertEqual(AudioWaveformChipLaw.ringAngleDegrees(fraction: .nan), -90, accuracy: 0.0001)
    }

    // MARK: - Le pourcentage

    func test_ringPercent_beforePlayback_isZero() {
        XCTAssertEqual(AudioWaveformChipLaw.ringPercent(fraction: 0, total: 65), 0)
    }

    func test_ringPercent_justBeforeTheEnd_isNotYetAHundred() {
        XCTAssertEqual(AudioWaveformChipLaw.ringPercent(fraction: 0.999, total: 65), 99)
    }

    func test_ringPercent_atTheEnd_isAHundred() {
        XCTAssertEqual(AudioWaveformChipLaw.ringPercent(fraction: 1, total: 65), 100)
        XCTAssertEqual(AudioWaveformChipLaw.ringPercent(fraction: 3, total: 65), 100)
    }

    func test_ringPercent_unknownDuration_isHidden() {
        XCTAssertNil(AudioWaveformChipLaw.ringPercent(fraction: 0.4, total: 0))
        XCTAssertNil(AudioWaveformChipLaw.ringPercent(fraction: 0.4, total: -3))
        XCTAssertNil(AudioWaveformChipLaw.ringPercent(fraction: 0.4, total: .nan))
        XCTAssertNil(AudioWaveformChipLaw.ringPercent(fraction: 0.4, total: .infinity))
    }

    func test_percentText_followsTheReaderLocale() {
        XCTAssertEqual(AudioWaveformChipLaw.percentText(37, locale: en), "37%")
        let french = AudioWaveformChipLaw.percentText(37, locale: fr)
        XCTAssertTrue(french.hasPrefix("37"))
        XCTAssertTrue(french.hasSuffix("%"))
        XCTAssertNotEqual(french, "37%")
    }

    func test_spokenPercent_truncatesLikeTheWrittenOne() {
        XCTAssertEqual(AudioWaveformChipLaw.spokenPercent(fraction: 0.999, locale: en), "99%")
        XCTAssertEqual(AudioWaveformChipLaw.spokenPercent(fraction: 1, locale: en), "100%")
        XCTAssertEqual(AudioWaveformChipLaw.spokenPercent(fraction: .nan, locale: en), "0%")
    }

    // MARK: - Le compteur ne redit pas le pourcentage

    func test_counterLabel_atRest_isTheTotalDuration() {
        XCTAssertEqual(AudioWaveformChipLaw.label(total: 65, elapsed: 0, fraction: 0, locale: en), "1:05")
    }

    func test_counterLabel_whilePlaying_countsDownWithoutThePercent() {
        XCTAssertEqual(AudioWaveformChipLaw.label(total: 65, elapsed: 5, fraction: 5.0 / 65, locale: en), "1:00")
        XCTAssertEqual(AudioWaveformChipLaw.countdownLabel(total: 60, elapsed: 12, locale: en), "0:48")
    }

    func test_counterLabel_unknownDuration_isSilent() {
        XCTAssertNil(AudioWaveformChipLaw.label(total: 0, elapsed: 0, fraction: 0, locale: en))
        XCTAssertNil(AudioWaveformChipLaw.label(total: .nan, elapsed: 4, fraction: 0.3, locale: en))
    }

    // MARK: - Qui parle dans l'anneau

    func test_ringVoice_ready_isPlayback() {
        XCTAssertEqual(AudioProgressRingRecipe.voice(isTransferring: false, isLoading: false), .playback)
    }

    func test_ringVoice_loadingOrDownloading_isTheTransfer() {
        XCTAssertEqual(AudioProgressRingRecipe.voice(isTransferring: true, isLoading: false), .transfer)
        XCTAssertEqual(AudioProgressRingRecipe.voice(isTransferring: false, isLoading: true), .transfer)
    }

    // MARK: - La géométrie

    func test_resolve_compact_wrapsThe36PointDisc() {
        let recipe = AudioProgressRingRecipe.resolve(discDiameter: 36)
        XCTAssertEqual(recipe.ringDiameter, 44)
        XCTAssertEqual(recipe.innerDiameter, 36)
        XCTAssertGreaterThanOrEqual(recipe.innerDiameter, 36)
    }

    func test_resolve_regular_wrapsThe40PointDisc() {
        let recipe = AudioProgressRingRecipe.resolve(discDiameter: 40)
        XCTAssertEqual(recipe.ringDiameter, 48)
        XCTAssertEqual(recipe.innerDiameter, 40)
        XCTAssertGreaterThanOrEqual(recipe.innerDiameter, 40)
    }

    func test_resolve_everyHostDisc_neverCoversItsGlyph() {
        for disc in [18.0, 20, 26, 36, 40, 44, 60] {
            let recipe = AudioProgressRingRecipe.resolve(discDiameter: disc)
            XCTAssertGreaterThanOrEqual(recipe.innerDiameter, disc, "disque de \(disc)")
            XCTAssertEqual(recipe.overhang, (recipe.ringDiameter - disc) / 2, accuracy: 0.0001)
            XCTAssertLessThanOrEqual(recipe.overhang, 6, "l'anneau déborde peu : la rangée ne bouge pas")
        }
    }

    func test_percentAnchor_sitsAtNoonOnTheDiscEdge_outsideItsFrame() {
        let recipe = AudioProgressRingRecipe.resolve(discDiameter: 36)
        let anchor = recipe.percentAnchor
        XCTAssertEqual(anchor.x, 0, accuracy: 0.0001)
        XCTAssertEqual(anchor.y, -18, accuracy: 0.0001)
    }

    func test_percentIsTappable_onlyWithAFullscreenHost() {
        XCTAssertTrue(AudioProgressRingRecipe.percentIsTappable(hasFullscreen: true))
        XCTAssertFalse(AudioProgressRingRecipe.percentIsTappable(hasFullscreen: false))
    }

    func test_restingTintOpacity_isAttenuated_andLiveIsFull() {
        XCTAssertEqual(AudioProgressRingRecipe.tintOpacity(isLive: true), 1)
        XCTAssertLessThan(AudioProgressRingRecipe.tintOpacity(isLive: false), 1)
    }

    // MARK: - Le texte contouré

    func test_outlineOffsets_surroundTheGlyphsInEightDirections() {
        let offsets = AudioOutlineRule.offsets(width: 1)
        XCTAssertEqual(offsets.count, 8)
        XCTAssertFalse(offsets.contains { $0.x == 0 && $0.y == 0 })
        XCTAssertEqual(Set(offsets.map { "\($0.x),\($0.y)" }).count, 8)
    }

    func test_outlineInk_contrastsWithItsOutline_inBothSchemes() {
        for isDark in [true, false] {
            let ink = AudioOutlineRule.ink(isDark: isDark)
            let outline = AudioOutlineRule.outline(isDark: isDark)
            XCTAssertGreaterThanOrEqual(
                MeeshyProgressRingRecipe.worstContrast(of: ink, on: [outline]), 4.5,
                isDark ? "sombre" : "clair")
        }
    }
}
