import XCTest
@testable import MeeshyUI

/// Une bulle qui sort de l'écran ne coupe ni le plein écran ni la fenêtre PiP
/// qui jouent la même piste, et fermer un plein écran laisse vivre le PiP
/// qu'on vient de lancer (#21527).
final class VideoReleaseOwnershipTests: XCTestCase {

    private static let media = "https://cdn.meeshy.me/a.mp4"
    private static let other = "https://cdn.meeshy.me/b.mp4"

    private func inlineMayRelease(surface: String = VideoReleaseOwnershipTests.media,
                                  active: String = VideoReleaseOwnershipTests.media,
                                  fullscreen: Bool = false,
                                  pip: Bool = false) -> Bool {
        SharedAVPlayerManager.mayInlineSurfaceRelease(surfaceMedia: surface,
                                                      activeMedia: active,
                                                      heldByFullscreen: fullscreen,
                                                      pipStartingOrEngaged: pip)
    }

    // MARK: - Le relâchement d'une surface en ligne

    func test_mayInlineSurfaceRelease_ownTrackNoHigherSurface_releases() {
        XCTAssertTrue(inlineMayRelease())
    }

    func test_mayInlineSurfaceRelease_fullscreenHoldsTheTrack_keepsIt() {
        XCTAssertFalse(inlineMayRelease(fullscreen: true))
    }

    func test_mayInlineSurfaceRelease_pipStartingOrEngaged_keepsIt() {
        XCTAssertFalse(inlineMayRelease(pip: true))
    }

    func test_mayInlineSurfaceRelease_anotherTrackIsActive_doesNothing() {
        XCTAssertFalse(inlineMayRelease(active: Self.other))
    }

    func test_mayInlineSurfaceRelease_emptyIdentity_doesNothing() {
        XCTAssertFalse(inlineMayRelease(surface: "", active: ""))
    }

    // MARK: - Le compte des tenues

    func test_fullscreenHolds_declaredTwiceReleasedOnce_stillHeld() {
        let twice = SharedAVPlayerManager.fullscreenHoldsAfter(
            SharedAVPlayerManager.fullscreenHoldsAfter([:], media: Self.media, delta: 1),
            media: Self.media, delta: 1)
        let once = SharedAVPlayerManager.fullscreenHoldsAfter(twice, media: Self.media, delta: -1)
        XCTAssertEqual(once[Self.media], 1)
    }

    func test_fullscreenHolds_releasedWithoutDeclaration_staysEmpty() {
        let holds = SharedAVPlayerManager.fullscreenHoldsAfter([:], media: Self.media, delta: -1)
        XCTAssertTrue(holds.isEmpty)
    }

    func test_fullscreenHolds_emptyMedia_isIgnored() {
        XCTAssertTrue(SharedAVPlayerManager.fullscreenHoldsAfter([:], media: "", delta: 1).isEmpty)
    }

    // MARK: - La fermeture d'un plein écran

    func test_fullscreenCloseDisposition_noPipAnywhere_stops() {
        XCTAssertEqual(
            SharedAVPlayerManager.fullscreenCloseDisposition(
                requestedHandOff: false, pipActive: false, pipStartingOrEngaged: false),
            .stops)
    }

    func test_fullscreenCloseDisposition_pipStillOpening_keepsPlayingInPip() {
        XCTAssertEqual(
            SharedAVPlayerManager.fullscreenCloseDisposition(
                requestedHandOff: false, pipActive: false, pipStartingOrEngaged: true),
            .keepsPlayingInPip)
    }

    func test_fullscreenCloseDisposition_pipActiveFromMenu_keepsPlayingInPip() {
        XCTAssertEqual(
            SharedAVPlayerManager.fullscreenCloseDisposition(
                requestedHandOff: false, pipActive: true, pipStartingOrEngaged: false),
            .keepsPlayingInPip)
    }

    func test_fullscreenCloseDisposition_gestureHandedOff_keepsPlayingInPip() {
        XCTAssertEqual(
            SharedAVPlayerManager.fullscreenCloseDisposition(
                requestedHandOff: true, pipActive: false, pipStartingOrEngaged: false),
            .keepsPlayingInPip)
    }

    // MARK: - Sur le moteur

    func test_releaseInline_trackHeldByFullscreen_keepsTheActiveTrack() async {
        await MainActor.run {
            let manager = SharedAVPlayerManager.shared
            manager.stop()
            manager.activeURL = Self.media
            manager.holdForFullscreen(urlString: Self.media)

            manager.releaseInline(urlString: Self.media)
            XCTAssertEqual(manager.activeURL, Self.media)

            manager.releaseFullscreenHold(urlString: Self.media)
            manager.releaseInline(urlString: Self.media)
            XCTAssertEqual(manager.activeURL, "")
        }
    }

    func test_closeFullscreen_noPip_releasesTheTrack() async {
        await MainActor.run {
            let manager = SharedAVPlayerManager.shared
            manager.stop()
            manager.activeURL = Self.media

            XCTAssertEqual(manager.closeFullscreen(urlString: Self.media), .stops)
            XCTAssertEqual(manager.activeURL, "")
        }
    }

    func test_closeFullscreen_anotherTrackActive_leavesIt() async {
        await MainActor.run {
            let manager = SharedAVPlayerManager.shared
            manager.stop()
            manager.activeURL = Self.other

            manager.closeFullscreen(urlString: Self.media)
            XCTAssertEqual(manager.activeURL, Self.other)
            manager.stop()
        }
    }
}
