import XCTest
import SwiftUI
import MeeshySDK
@testable import MeeshyUI

/// **L'avancement d'un son est un anneau autour de lecture / arrêt** (#21526,
/// directive porteur du 2026-12-04) : il part de midi, tourne dans le sens
/// horaire, et son pourcentage, posé là où le parcours commence et finit, ouvre le plein écran. La règle est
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

    func test_ringPercent_isRoundedToTheNearestInteger_likeTheKitRing() {
        XCTAssertEqual(AudioWaveformChipLaw.ringPercent(fraction: 0.374, total: 65), 37)
        XCTAssertEqual(AudioWaveformChipLaw.ringPercent(fraction: 0.376, total: 65), 38)
        XCTAssertEqual(AudioWaveformChipLaw.ringPercent(fraction: 0.004, total: 65), 0)
        XCTAssertEqual(AudioWaveformChipLaw.ringPercent(fraction: 0.994, total: 65), 99)
        for fraction in [0.0, 0.123, 0.376, 0.5, 0.994, 1.0] {
            let kit = MeeshyProgressRingRecipe.resolve(
                progress: fraction, diameter: 44, sweeps: false, showsPercent: true, hasCenter: false,
                tone: nil, reduceMotion: false, increasedContrast: false).percent
            XCTAssertEqual(AudioWaveformChipLaw.ringPercent(fraction: fraction, total: 65), kit,
                           "le pourcentage écrit sous le bouton est celui que l'anneau du kit calcule (\(fraction))")
        }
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

    func test_percentText_isTheKitRingFormatting() {
        for locale in [en, fr, Locale(identifier: "ar_SA")] {
            XCTAssertEqual(AudioWaveformChipLaw.percentText(62, locale: locale),
                           MeeshyProgressRingRecipe.percentText(62, locale: locale))
        }
    }

    func test_spokenPercent_roundsLikeTheWrittenOne() {
        XCTAssertEqual(AudioWaveformChipLaw.spokenPercent(fraction: 0.376, locale: en), "38%")
        XCTAssertEqual(AudioWaveformChipLaw.spokenPercent(fraction: 0.994, locale: en), "99%")
        XCTAssertEqual(AudioWaveformChipLaw.spokenPercent(fraction: 1, locale: en), "100%")
        XCTAssertEqual(AudioWaveformChipLaw.spokenPercent(fraction: .nan, locale: en), "0%")
    }

    // MARK: - Le pourcentage dit ce que dit l'anneau

    func test_shownPercent_livePlayback_isThePlaybackPercent() {
        XCTAssertEqual(AudioProgressRingRecipe.shownPercent(voice: .playback, isLive: true, playbackPercent: 37, transferFraction: nil), 37)
        XCTAssertEqual(AudioProgressRingRecipe.shownPercent(voice: .playback, isLive: true, playbackPercent: 37, transferFraction: 0.6), 37,
                       "hors transfert, une fraction de transfert traînante ne parle pas")
    }

    func test_shownPercent_atRest_isHidden_evenWhenTheNoteWasHeardInFull() {
        XCTAssertNil(AudioProgressRingRecipe.shownPercent(voice: .playback, isLive: false, playbackPercent: 100, transferFraction: nil),
                     "au repos, « 100 % » ne veut rien dire : c'est la part déjà écoutée, pas une lecture en cours (#21889)")
        XCTAssertNil(AudioProgressRingRecipe.shownPercent(voice: .playback, isLive: false, playbackPercent: 0, transferFraction: nil))
        XCTAssertNil(AudioProgressRingRecipe.shownPercent(voice: .playback, isLive: false, playbackPercent: 42, transferFraction: nil),
                     "une reprise mémorisée ne s'annonce pas au repos")
    }

    func test_shownPercent_knownTransfer_isTheTransferPercent_atRestOrLive() {
        XCTAssertEqual(AudioProgressRingRecipe.shownPercent(voice: .transfer, isLive: false, playbackPercent: 0, transferFraction: 0.6), 60,
                       "un anneau à 60 % de téléchargement ne porte pas « 0 % »")
        XCTAssertEqual(AudioProgressRingRecipe.shownPercent(voice: .transfer, isLive: true, playbackPercent: 37, transferFraction: 2), 100)
    }

    func test_shownPercent_sweepingTransfer_speaksOnlyForALivePlayback() {
        XCTAssertEqual(AudioProgressRingRecipe.shownPercent(voice: .transfer, isLive: true, playbackPercent: 37, transferFraction: nil), 37)
        XCTAssertNil(AudioProgressRingRecipe.shownPercent(voice: .transfer, isLive: false, playbackPercent: 100, transferFraction: nil))
    }

    func test_shownPercent_unknownDuration_staysHidden_evenDuringATransfer() {
        XCTAssertNil(AudioProgressRingRecipe.shownPercent(voice: .playback, isLive: true, playbackPercent: nil, transferFraction: nil))
        XCTAssertNil(AudioProgressRingRecipe.shownPercent(voice: .transfer, isLive: true, playbackPercent: nil, transferFraction: 0.6))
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

    func test_percentEdge_sitsAgainstTheButton_overlappingTheRingStroke() {
        for disc in [18.0, 20, 26, 36, 40, 44, 60] {
            let recipe = AudioProgressRingRecipe.resolve(discDiameter: disc)
            XCTAssertEqual(recipe.percentEdge, disc / 2 + AudioProgressRingRecipe.percentGap,
                           accuracy: 0.0001, "disque de \(disc)")
            XCTAssertLessThan(recipe.percentEdge, recipe.ringDiameter / 2,
                              "disque de \(disc) : le pourcentage mord sur le trait de l'anneau (#25948)")
            XCTAssertGreaterThanOrEqual(recipe.percentEdge - Double(AudioOutlineRule.width), disc / 2,
                                        "disque de \(disc) : son contour n'entre pas dans le bouton")
        }
        XCTAssertEqual(AudioProgressRingRecipe.resolve(discDiameter: 36).percentEdge, 19, accuracy: 0.0001)
        XCTAssertEqual(AudioProgressRingRecipe.resolve(discDiameter: 40).percentEdge, 21, accuracy: 0.0001)
    }

    func test_percentTouchReach_reachesTheDiscFrame_neverEntersIt() {
        for disc in [18.0, 20, 26, 36, 40, 44, 60] {
            let recipe = AudioProgressRingRecipe.resolve(discDiameter: disc)
            XCTAssertGreaterThan(recipe.percentTouchReach, 0, "disque de \(disc)")
            XCTAssertEqual(recipe.percentEdge - recipe.percentTouchReach, disc / 2, accuracy: 0.0001,
                           "disque de \(disc) : la cible va jusqu'au cadre du bouton, sans y entrer")
        }
    }

    func test_percentFont_isTheSmallestOfTheDesignSystem() {
        XCTAssertEqual(AudioProgressRingRecipe.percentFontSize, MeeshyFont.microSize)
        XCTAssertLessThan(AudioProgressRingRecipe.percentFontSize, MeeshyFont.captionSize)
    }

    // MARK: - L'anneau inscrit

    func test_inscribed_staysInsideTheFrame_andTightensTheDisc() {
        for frame in [44.0, 60] {
            let recipe = AudioProgressRingRecipe.inscribed(frameDiameter: frame)
            XCTAssertEqual(recipe.ringDiameter, frame, "l'anneau ne sort pas du cadre")
            XCTAssertEqual(recipe.stroke, MeeshyProgressRingRecipe.strokeWidth(diameter: frame))
            XCTAssertEqual(recipe.innerDiameter, frame - 2 * recipe.stroke, accuracy: 0.0001)
            XCTAssertEqual(recipe.discDiameter, recipe.innerDiameter)
            XCTAssertEqual(recipe.overhang, recipe.stroke, accuracy: 0.0001)
        }
        XCTAssertEqual(AudioProgressRingRecipe.inscribed(frameDiameter: 60).innerDiameter, 50)
        XCTAssertEqual(AudioProgressRingRecipe.inscribed(frameDiameter: 44).innerDiameter, 36)
    }

    func test_inscribed_degenerateFrames_neverGoNegative() {
        for frame in [0.0, -8, .nan, .infinity] {
            let recipe = AudioProgressRingRecipe.inscribed(frameDiameter: frame)
            XCTAssertEqual(recipe.ringDiameter, 0)
            XCTAssertEqual(recipe.innerDiameter, 0)
        }
    }

    // MARK: - L'arc du kit part de midi, sous le pourcentage

    func test_kitArc_startsAtNoon_andStaysThere() throws {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let ring = try String(contentsOf: root.appendingPathComponent("Sources/MeeshyUI/Kit/MeeshyProgressRing.swift"), encoding: .utf8)
        let start = Int(AudioWaveformChipLaw.kitRingStartDegrees)
        XCTAssertEqual(start, -90)
        XCTAssertEqual(AudioWaveformChipLaw.ringRotationDegrees, 0)
        XCTAssertTrue(ring.contains(".trim(from: 0, to: fraction)"), "l'arc grandit depuis son origine, dans le sens du tracé (horaire)")
        XCTAssertTrue(ring.contains(".rotationEffect(.degrees(\(start)))"),
                      "l'arc de K09 part de midi : les lecteurs audio le gardent tel quel")
    }

    // MARK: - Rien du lecteur ne sort de sa rangée (#26102)

    /// Le pourcentage et l'anneau tiennent dans la rangée, carte ou non : un hôte
    /// qui découpe n'a plus rien à couper.
    func test_row_holdsThePercentAndTheRing_withAndWithoutCard() {
        for chrome in AudioPlayerChrome.allCases {
            for isCompact in [true, false] {
                let plan = AudioPlayerChromePlan.plan(for: chrome)
                let recipe = AudioProgressRingRecipe.resolve(discDiameter: isCompact ? 36 : 40)
                let margin = Double(plan.rowPadding(isCompact: isCompact))
                XCTAssertGreaterThanOrEqual(margin + recipe.rowReserve(lines: 1, clearance: margin), recipe.percentDepth(lines: 1))
                XCTAssertGreaterThanOrEqual(margin, recipe.overhang, "l'anneau tient au-dessus et au-dessous")
                XCTAssertGreaterThanOrEqual(Double(plan.rowInset(isCompact: isCompact)), recipe.overhang, "et sur les côtés")
            }
        }
    }

    // MARK: - La cible du pourcentage

    func test_percentTouchTarget_isAsWideAsATapTarget_andStaysOutOfTheDisc() {
        XCTAssertEqual(AudioProgressRingRecipe.percentTouchMinWidth, MeeshyControlSize.tapTarget)
        for disc in [36.0, 40] {
            let recipe = AudioProgressRingRecipe.resolve(discDiameter: disc)
            XCTAssertGreaterThan(recipe.percentTouchReach, 0)
            XCTAssertLessThanOrEqual(recipe.percentTouchReach, Double(AudioWaveformStripLayout.flatRowPadding),
                                     "la cible reste dans le débord de l'anneau, jamais dans le bouton")
            let beyondDisc = (Double(AudioProgressRingRecipe.percentTouchMinWidth) - disc) / 2
            XCTAssertLessThan(beyondDisc, 8, "la cible ne rejoint pas la nappe de frottement, à 8 pt du disque au plus près")
        }
    }

    func test_percent_doesNotGrowWithTheTextSize() {
        XCTAssertEqual(AudioProgressRingRecipe.percentMaxDynamicTypeSize, .large)
    }

    // MARK: - La projection par pas

    func test_quantized_outOfBoundsOrNotANumber_isClamped() {
        XCTAssertEqual(AudioProgressRingRecipe.quantized(-1), 0)
        XCTAssertEqual(AudioProgressRingRecipe.quantized(4), 1)
        XCTAssertEqual(AudioProgressRingRecipe.quantized(.nan), 0)
        XCTAssertEqual(AudioProgressRingRecipe.quantized(.infinity), 0)
    }

    func test_quantized_movesOnlyWhenAStepIsCrossed() {
        XCTAssertEqual(AudioProgressRingRecipe.quantized(0.501), AudioProgressRingRecipe.quantized(0.505))
        XCTAssertNotEqual(AudioProgressRingRecipe.quantized(0.50), AudioProgressRingRecipe.quantized(0.53))
        XCTAssertEqual(AudioProgressRingRecipe.quantized(0.5), 0.5, accuracy: 0.0001)
        XCTAssertEqual(AudioProgressRingRecipe.progressStep, 0.02, accuracy: 0.0001)
    }

    func test_percentIsInteractive_outsideFullscreen_isAButton() {
        XCTAssertTrue(AudioProgressRingRecipe.percentIsInteractive(inFullscreen: false))
        XCTAssertFalse(AudioProgressRingRecipe.percentIsInteractive(inFullscreen: true))
    }

    func test_percentIsInteractive_onlyWithAFullscreenHost_andNeverInFullscreen() {
        XCTAssertTrue(AudioProgressRingRecipe.percentIsInteractive(inFullscreen: false, hasFullscreen: true))
        XCTAssertFalse(AudioProgressRingRecipe.percentIsInteractive(inFullscreen: false, hasFullscreen: false))
        XCTAssertFalse(AudioProgressRingRecipe.percentIsInteractive(inFullscreen: true, hasFullscreen: true))
        XCTAssertFalse(AudioProgressRingRecipe.percentIsInteractive(inFullscreen: true, hasFullscreen: false))
    }

    // MARK: - La porte du plein écran

    func test_fullscreenDoor_percentWritten_isThePercent() {
        XCTAssertEqual(AudioProgressRingRecipe.fullscreenDoor(titleCanOpen: true, percentIsWritten: true,
                                                             hasFullscreen: true, inFullscreen: false), .percent)
    }

    func test_fullscreenDoor_percentSilent_isTheTitleWhenItCanOpen() {
        XCTAssertEqual(AudioProgressRingRecipe.fullscreenDoor(titleCanOpen: true, percentIsWritten: false,
                                                             hasFullscreen: true, inFullscreen: false), .title)
        XCTAssertEqual(AudioProgressRingRecipe.fullscreenDoor(titleCanOpen: false, percentIsWritten: false,
                                                             hasFullscreen: true, inFullscreen: false), .absent)
    }

    func test_fullscreenDoor_withoutHostOrInFullscreen_isNone() {
        for written in [true, false] {
            XCTAssertEqual(AudioProgressRingRecipe.fullscreenDoor(titleCanOpen: true, percentIsWritten: written,
                                                                 hasFullscreen: false, inFullscreen: false), .absent)
            XCTAssertEqual(AudioProgressRingRecipe.fullscreenDoor(titleCanOpen: true, percentIsWritten: written,
                                                                 hasFullscreen: true, inFullscreen: true), .absent)
        }
    }

    // MARK: - La voix et le pourcentage écrit, lus depuis la disponibilité

    func test_voice_fromAvailability_transferWhileDownloadingOrLoading() {
        XCTAssertEqual(AudioProgressRingRecipe.voice(availability: .ready, isLoading: false), .playback)
        XCTAssertEqual(AudioProgressRingRecipe.voice(availability: .ready, isLoading: true), .transfer)
        XCTAssertEqual(AudioProgressRingRecipe.voice(availability: .downloading(progress: 0.3), isLoading: false), .transfer)
        XCTAssertEqual(AudioProgressRingRecipe.voice(availability: .needsDownload, isLoading: true), .playback)
    }

    func test_transferFraction_onlyForACountingDownload() {
        XCTAssertNil(AudioProgressRingRecipe.transferFraction(availability: .ready))
        XCTAssertNil(AudioProgressRingRecipe.transferFraction(availability: .needsDownload))
        XCTAssertNil(AudioProgressRingRecipe.transferFraction(availability: .downloading(progress: 0)))
        XCTAssertEqual(AudioProgressRingRecipe.transferFraction(availability: .downloading(progress: 0.4)) ?? 0, 0.4, accuracy: 0.0001)
    }

    func test_writtenPercent_restingIsSilent_liveIsWritten() {
        XCTAssertNil(AudioProgressRingRecipe.writtenPercent(availability: .ready, isLoading: false, isLive: false,
                                                            percent: 40, showsPlaybackRing: true))
        XCTAssertEqual(AudioProgressRingRecipe.writtenPercent(availability: .ready, isLoading: false, isLive: true,
                                                              percent: 40, showsPlaybackRing: true), 40)
        XCTAssertEqual(AudioProgressRingRecipe.writtenPercent(availability: .downloading(progress: 0.25), isLoading: false,
                                                              isLive: false, percent: 40, showsPlaybackRing: true), 25)
        XCTAssertNil(AudioProgressRingRecipe.writtenPercent(availability: .ready, isLoading: false, isLive: true,
                                                            percent: nil, showsPlaybackRing: true))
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
