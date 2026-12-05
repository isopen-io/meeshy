import XCTest
@testable import MeeshyUI

/// Les règles de chrome du lecteur vidéo plein écran (#21527).
final class FullscreenVideoChromeRuleTests: XCTestCase {

    private func delay(visible: Bool = true, playing: Bool = true,
                       scrubbing: Bool = false, voiceOver: Bool = false) -> Double? {
        FullscreenVideoChromeRule.autoHideDelay(chromeVisible: visible, isPlaying: playing,
                                                isScrubbing: scrubbing, voiceOverRunning: voiceOver)
    }

    // MARK: - L'effacement automatique

    func test_autoHideDelay_playingWithChromeVisible_isTheSharedDelay() {
        XCTAssertEqual(delay(), FullscreenChromeMetrics.autoHideDelay)
    }

    func test_autoHideDelay_paused_neverHides() {
        XCTAssertNil(delay(playing: false))
    }

    func test_autoHideDelay_whileScrubbing_neverHides() {
        XCTAssertNil(delay(scrubbing: true))
    }

    func test_autoHideDelay_underVoiceOver_neverHides() {
        XCTAssertNil(delay(voiceOver: true))
    }

    func test_autoHideDelay_chromeAlreadyHidden_hasNothingToHide() {
        XCTAssertNil(delay(visible: false))
    }

    func test_showsChrome_underVoiceOver_staysEvenWhenHidingWasRequested() {
        XCTAssertTrue(FullscreenVideoChromeRule.showsChrome(requested: false, voiceOverRunning: true))
        XCTAssertFalse(FullscreenVideoChromeRule.showsChrome(requested: false, voiceOverRunning: false))
        XCTAssertTrue(FullscreenVideoChromeRule.showsChrome(requested: true, voiceOverRunning: false))
    }

    // MARK: - Le centre

    func test_center_playerMounted_isTheTransport() {
        XCTAssertEqual(FullscreenVideoChromeRule.center(playerMounted: true, didInitialLoad: true, loadFailed: false, isClosing: false),
                       .transport)
    }

    func test_center_trackReleasedAfterAFirstLoad_offersReplay() {
        XCTAssertEqual(FullscreenVideoChromeRule.center(playerMounted: false, didInitialLoad: true, loadFailed: false, isClosing: false),
                       .replay)
    }

    func test_center_beforeTheFirstLoad_isEmpty() {
        XCTAssertEqual(FullscreenVideoChromeRule.center(playerMounted: false, didInitialLoad: false, loadFailed: false, isClosing: false),
                       .empty)
    }

    func test_center_loadFailed_leavesTheRetryToItsOwnScreen() {
        XCTAssertEqual(FullscreenVideoChromeRule.center(playerMounted: false, didInitialLoad: true, loadFailed: true, isClosing: false),
                       .empty)
    }

    func test_center_whileClosing_offersNothingToReplay() {
        XCTAssertEqual(FullscreenVideoChromeRule.center(playerMounted: false, didInitialLoad: true, loadFailed: false, isClosing: true),
                       .empty)
        XCTAssertEqual(FullscreenVideoChromeRule.center(playerMounted: true, didInitialLoad: true, loadFailed: false, isClosing: true),
                       .transport,
                       "une piste passée à la fenêtre PiP reste montée jusqu'au bout de la fermeture")
    }

    // MARK: - Le glissement de fermeture

    func test_dragOffset_upwardTranslation_doesNotMoveTheFrame() {
        XCTAssertEqual(FullscreenVideoChromeRule.dragOffset(translationHeight: -40), 0)
        XCTAssertEqual(FullscreenVideoChromeRule.dragOffset(translationHeight: 72), 72)
    }

    func test_dragOutcome_atTheSharedThreshold_cancels_beyondItDismisses() {
        let threshold = FullscreenChromeMetrics.dismissDragThreshold
        XCTAssertEqual(FullscreenVideoChromeRule.dragOutcome(translationHeight: threshold), .cancels)
        XCTAssertEqual(FullscreenVideoChromeRule.dragOutcome(translationHeight: threshold + 1), .dismisses)
    }

    // MARK: - La barre de progression

    func test_fraction_clampsToTheTrack_andSurvivesAZeroWidth() {
        XCTAssertEqual(VideoSeekBarRule.fraction(locationX: -10, width: 200), 0)
        XCTAssertEqual(VideoSeekBarRule.fraction(locationX: 50, width: 200), 0.25)
        XCTAssertEqual(VideoSeekBarRule.fraction(locationX: 400, width: 200), 1)
        XCTAssertEqual(VideoSeekBarRule.fraction(locationX: 10, width: 0), 0)
    }

    func test_percent_roundsAndClamps() {
        XCTAssertEqual(VideoSeekBarRule.percent(progress: 0.426), 43)
        XCTAssertEqual(VideoSeekBarRule.percent(progress: 1.4), 100)
        XCTAssertEqual(VideoSeekBarRule.percent(progress: .nan), 0)
    }

    func test_adjustment_isTheSkipStepInBothDirections() {
        XCTAssertEqual(VideoSeekBarRule.adjustment(increments: true), VideoSeekBarRule.skipStep)
        XCTAssertEqual(VideoSeekBarRule.adjustment(increments: false), -VideoSeekBarRule.skipStep)
    }

    // MARK: - Le clavier

    func test_shortcuts_resolveToRealKeyboardShortcuts_andLeaveBareArrowsToThePager() {
        for combo in [VideoTransportShortcuts.playPause,
                      VideoTransportShortcuts.seekBackward,
                      VideoTransportShortcuts.seekForward] {
            XCTAssertNotNil(MeeshyKeyShortcutLaw.keyboardShortcut(for: combo))
        }
        XCTAssertNotEqual(VideoTransportShortcuts.seekBackward, [.left])
        XCTAssertNotEqual(VideoTransportShortcuts.seekForward, [.right])
    }

    // MARK: - Le câblage

    private func source(_ relative: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI").appendingPathComponent(relative)
        return try String(contentsOf: url, encoding: .utf8)
    }

    func test_fullscreenRenderer_noLongerHidesItsChromeWithATimer() throws {
        let renderer = try source("Media/MeeshyVideoPlayer+Renderers.swift")
        XCTAssertFalse(renderer.contains("Timer.scheduledTimer"))
        XCTAssertTrue(renderer.contains("FullscreenVideoChromeRule.autoHideDelay("))
        XCTAssertTrue(renderer.contains("FullscreenVideoChromeRule.dragOutcome("))
        XCTAssertFalse(renderer.contains("translation.height > 150"))
    }

    func test_fullscreenRenderer_marksItsClosing_beforeItReleasesTheTrack() throws {
        let renderer = try source("Media/MeeshyVideoPlayer+Renderers.swift")
        guard let closing = renderer.range(of: "isClosing = true"),
              let release = renderer.range(of: "manager.closeFullscreen(urlString: player.attachment.fileUrl") else {
            return XCTFail("la fermeture ne se déclare plus avant de rendre la piste")
        }
        XCTAssertLessThan(closing.lowerBound, release.lowerBound)
        XCTAssertTrue(renderer.contains("isClosing: isClosing)"))
    }

    /// Ouvert sur une piste que la bulle jouait déjà, le lecteur n'est jamais
    /// passé par son chargement : sans cette marque, la fin du flux le
    /// rechargeait et rejouait la vidéo d'elle-même.
    func test_fullscreenRenderer_aTrackAlreadyMounted_countsAsItsFirstLoad() throws {
        let renderer = try source("Media/MeeshyVideoPlayer+Renderers.swift")
        guard let surface = renderer.range(of: "MeeshyVideoSurface("),
              let loading = renderer.range(of: "guard !didInitialLoad else { return }") else {
            return XCTFail("la surface ou le chargement initial sont introuvables")
        }
        let mounted = String(renderer[surface.lowerBound..<loading.lowerBound])
        XCTAssertTrue(mounted.contains(".onAppear { didInitialLoad = true }"))
    }

    func test_seekBar_isNamedValuedAndAdjustable() throws {
        let transport = try source("Media/VideoTransportControls.swift")
        XCTAssertTrue(transport.contains(".accessibilityAdjustableAction"))
        XCTAssertTrue(transport.contains("VideoSeekBarRule.percent("))
        XCTAssertTrue(transport.contains("@GestureState private var isSeeking"))
        XCTAssertTrue(transport.contains("MediaScrubbingPreferenceKey.self"))
    }
}
