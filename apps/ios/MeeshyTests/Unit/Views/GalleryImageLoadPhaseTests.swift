import XCTest
@testable import Meeshy

/// #8141 — une pièce dont le fichier est introuvable sort de l'état
/// « chargement » vers un état dessiné, et « Réessayer » rejoue la requête.
@MainActor
final class GalleryImageLoadPhaseTests: XCTestCase {

    func test_fail_currentAttempt_leavesLoadingForTheFailedState() {
        var phase = GalleryImageLoadPhase()
        phase.fail(attempt: phase.attempt)
        XCTAssertTrue(phase.isFailed)
    }

    func test_retry_afterFailure_loadsAgainUnderANewAttempt() {
        var phase = GalleryImageLoadPhase()
        phase.fail(attempt: 0)
        phase.retry()
        XCTAssertFalse(phase.isFailed)
        XCTAssertEqual(phase.attempt, 1)
    }

    func test_fail_staleAttemptAfterRetry_isIgnored() {
        var phase = GalleryImageLoadPhase()
        phase.fail(attempt: 0)
        phase.retry()
        phase.fail(attempt: 0)
        XCTAssertFalse(phase.isFailed, "l'échec d'une tentative déjà remplacée ne refait pas échouer la page")
    }

    func test_galleryImagePage_reportsFullImageFailureAndDrawsTheUnavailableState() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Views/ConversationMediaGalleryView+Pages.swift")
        let source = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
        XCTAssertTrue(source.contains("onFullImageFailure:"), "la page image doit écouter l'échec du plein format")
        XCTAssertTrue(source.contains("GalleryMediaUnavailableView("), "un échec se dessine, jamais un indicateur infini")
    }

    // MARK: - Une vidéo que le moteur n'a pas montée (#21527)

    func test_verdict_noEnginePlayerAfterSynchronousLoad_isFailed() {
        XCTAssertEqual(GalleryVideoLoadRule.verdict(enginePlayerPresent: false), .failed)
        XCTAssertEqual(GalleryVideoLoadRule.verdict(enginePlayerPresent: true), .mounted)
    }

    func test_center_loadFailed_drawsTheUnavailableStateEvenWhenTheTrackIsNamed() {
        XCTAssertEqual(GalleryVideoLoadRule.center(loadFailed: true, isPlayerAttached: true), .unavailable)
        XCTAssertEqual(GalleryVideoLoadRule.center(loadFailed: true, isPlayerAttached: false), .unavailable)
    }

    func test_center_trackAttached_handsThePlayPauseToTheTransport() {
        XCTAssertEqual(GalleryVideoLoadRule.center(loadFailed: false, isPlayerAttached: true), .transport)
    }

    func test_center_noTrack_offersPlayOrDownload() {
        XCTAssertEqual(GalleryVideoLoadRule.center(loadFailed: false, isPlayerAttached: false), .playOrDownload)
    }

    func test_seekZonesArmed_withoutAMountedTrack_neverArms() {
        XCTAssertFalse(GalleryVideoLoadRule.seekZonesArmed(isActive: true, center: .unavailable))
        XCTAssertFalse(GalleryVideoLoadRule.seekZonesArmed(isActive: true, center: .playOrDownload))
        XCTAssertFalse(GalleryVideoLoadRule.seekZonesArmed(isActive: false, center: .transport))
        XCTAssertTrue(GalleryVideoLoadRule.seekZonesArmed(isActive: true, center: .transport))
    }

    func test_galleryVideoPage_readsTheEngineRightAfterLoad_andDrawsTheFailure() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Views/ConversationMediaGalleryView+PagesVideo.swift")
        let source = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
        XCTAssertTrue(source.contains("GalleryVideoLoadRule.verdict(enginePlayerPresent: videoManager.player != nil)"),
                      "le lecteur se lit juste après le chargement synchrone")
        XCTAssertTrue(source.contains("GalleryMediaUnavailableView(onRetry: { retryLoad() })"),
                      "un montage refusé se dessine, avec « Réessayer »")
    }
}
