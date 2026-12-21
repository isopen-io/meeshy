import XCTest
@testable import MeeshySDK
@testable import MeeshyUI

/// **Un seul contrôle monté à la fois sur le bouton d'un média** (directive porteur du 2026-12-21, #21831) :
/// à télécharger, puis l'anneau du transfert, puis la lecture, et « réessayer » après un échec. La loi est pure ;
/// la commande du kit la consomme.
final class MediaPlayControlFaceTests: XCTestCase {

    func test_face_needsDownload_isTheDownloadButton() {
        XCTAssertEqual(MediaPlayControlFace.of(availability: .needsDownload, isLoading: false, isPlaying: false,
                                               hasFailed: false), .download)
    }

    func test_face_downloading_isTheTransferRing_withItsKnownFraction() {
        XCTAssertEqual(MediaPlayControlFace.of(availability: .downloading(progress: 0.4), isLoading: false,
                                               isPlaying: false, hasFailed: false), .transfer(fraction: 0.4))
        XCTAssertEqual(MediaPlayControlFace.of(availability: .downloading(progress: 0), isLoading: false,
                                               isPlaying: false, hasFailed: false), .transfer(fraction: nil))
    }

    func test_face_readyLoading_isTheLoadingRing() {
        XCTAssertEqual(MediaPlayControlFace.of(availability: .ready, isLoading: true, isPlaying: false,
                                               hasFailed: false), .loading)
    }

    func test_face_ready_isThePlaybackToggle() {
        XCTAssertEqual(MediaPlayControlFace.of(availability: .ready, isLoading: false, isPlaying: true,
                                               hasFailed: false), .play(isPlaying: true))
        XCTAssertEqual(MediaPlayControlFace.of(availability: .ready, isLoading: false, isPlaying: false,
                                               hasFailed: false), .play(isPlaying: false))
    }

    func test_face_afterAFailure_isRetry_unlessATransferIsRunningAgain() {
        XCTAssertEqual(MediaPlayControlFace.of(availability: .needsDownload, isLoading: false, isPlaying: false,
                                               hasFailed: true), .retry)
        XCTAssertEqual(MediaPlayControlFace.of(availability: .ready, isLoading: false, isPlaying: false,
                                               hasFailed: true), .retry)
        XCTAssertEqual(MediaPlayControlFace.of(availability: .downloading(progress: 0.1), isLoading: false,
                                               isPlaying: false, hasFailed: true), .transfer(fraction: 0.1))
    }

    func test_showsSize_onlyWhileTheFileIsNotYetHere() {
        XCTAssertTrue(MediaPlayControlFace.download.showsSize)
        XCTAssertTrue(MediaPlayControlFace.retry.showsSize)
        XCTAssertTrue(MediaPlayControlFace.transfer(fraction: 0.3).showsSize)
        XCTAssertFalse(MediaPlayControlFace.play(isPlaying: false).showsSize)
        XCTAssertFalse(MediaPlayControlFace.loading.showsSize)
    }

    func test_kind_ignoresTheMovingFraction_soTheSwapAnimatesOnlyBetweenControls() {
        XCTAssertEqual(MediaPlayControlFace.transfer(fraction: 0.1).kind, MediaPlayControlFace.transfer(fraction: 0.9).kind)
        XCTAssertNotEqual(MediaPlayControlFace.download.kind, MediaPlayControlFace.transfer(fraction: nil).kind)
        XCTAssertNotEqual(MediaPlayControlFace.retry.kind, MediaPlayControlFace.download.kind)
    }
}
