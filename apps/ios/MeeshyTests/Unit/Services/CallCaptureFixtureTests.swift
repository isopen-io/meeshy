import XCTest
@testable import Meeshy

#if DEBUG && canImport(WebRTC)
import WebRTC

/// #24166 — au simulateur, `-MeeshyCaptureFixture` (la caméra de recette du composer, #9351)
/// alimente aussi la caméra d'un appel : la recette vidéo se fait sans iPhone, avec le même
/// outil, et rien de cela n'existe hors DEBUG.
final class CallCaptureFixtureTests: XCTestCase {

    private final class FrameRecorder: NSObject, RTCVideoCapturerDelegate, @unchecked Sendable {
        private(set) var frames: [RTCVideoFrame] = []
        func capturer(_ capturer: RTCVideoCapturer, didCapture frame: RTCVideoFrame) {
            frames.append(frame)
        }
    }

    func test_capturesFromFixture_onlyWithTheLaunchArgument() {
        XCTAssertFalse(P2PWebRTCClient.capturesFromFixture(arguments: []))
        #if targetEnvironment(simulator)
        XCTAssertTrue(P2PWebRTCClient.capturesFromFixture(arguments: [ComposerCaptureFixture.argument]))
        #endif
    }

    func test_filterDelegate_takesTheSensorBuffer_andForwardsItUpright() throws {
        let recorder = FrameRecorder()
        let delegate = VideoFilterCapturerDelegate(target: recorder, pipeline: VideoFilterPipeline())
        let buffer = try XCTUnwrap(ComposerCaptureFixture.sensorBuffer(phase: 0.2))

        delegate.inject(buffer)

        let frame = try XCTUnwrap(recorder.frames.first)
        XCTAssertEqual(frame.rotation, ._90, "le capteur sert la scène couchée, comme un objectif")
        XCTAssertEqual(Int(frame.width), CVPixelBufferGetWidth(buffer))
        XCTAssertTrue(delegate.isActive)
    }
}
#endif
