import CoreVideo
import Foundation
import os

#if canImport(WebRTC)
import WebRTC

// #24166 — au simulateur, la caméra de recette du composer (`-MeeshyCaptureFixture`, #9351)
// devient aussi la caméra de l'appel : ses trames entrent par le délégué des filtres, comme
// celles de `RTCCameraVideoCapturer`, et partent au pair. Rien hors DEBUG.

extension P2PWebRTCClient {
    nonisolated static func capturesFromFixture(arguments: [String] = ProcessInfo.processInfo.arguments) -> Bool {
        #if DEBUG
        return ComposerCaptureFixture.isActive(arguments: arguments)
        #else
        return false
        #endif
    }

    /// The simulator's AVCaptureDevice.DiscoverySession returns phantom devices, and
    /// RTCCameraVideoCapturer.startCapture fails there (FigCaptureSourceRemote err=-17281):
    /// a typed error lets the UI degrade to audio-only (calls SOTA redesign spec, §4.8),
    /// unless the recette camera feeds the call.
    func buildSimulatorVideoTrack() async throws {
        guard Self.capturesFromFixture() else {
            Logger.webrtc.warning("[WEBRTC] simulator detected — skipping video capture (audio-only fallback)")
            throw WebRTCError.simulatorVideoUnsupported
        }
        await buildFixtureVideoTrack()
    }

    private func buildFixtureVideoTrack() async {
        let source = factory.videoSource()
        let track = factory.videoTrack(with: source, trackId: "video0")
        track.isEnabled = true
        localVideoTrack_ = track
        let delegate = VideoFilterCapturerDelegate(target: source, pipeline: videoFilterPipeline)
        videoFilterDelegate = delegate
        #if DEBUG
        let session: CallCaptureFixtureSession = await MainActor.run {
            let driver = ComposerCaptureFixtureDriver()
            driver.start(feeding: delegate)
            return CallCaptureFixtureSession(driver: driver, sink: delegate)
        }
        captureFixture = session
        Logger.webrtc.info("[WEBRTC] capture fixture feeding the call camera (simulator)")
        #endif
    }

    func pauseCaptureFixture() {
        #if DEBUG
        guard let session = captureFixture as? CallCaptureFixtureSession else { return }
        Task { @MainActor in session.driver.stop() }
        #endif
    }

    func resumeCaptureFixture() {
        #if DEBUG
        guard let session = captureFixture as? CallCaptureFixtureSession else { return }
        Task { @MainActor in session.driver.start(feeding: session.sink) }
        #endif
    }

    func releaseCaptureFixture() {
        #if DEBUG
        guard let session = captureFixture as? CallCaptureFixtureSession else { return }
        captureFixture = nil
        Task { @MainActor in session.driver.stop() }
        #endif
    }
}

#if DEBUG
final class CallCaptureFixtureSession {
    let driver: ComposerCaptureFixtureDriver
    let sink: VideoFilterCapturerDelegate

    init(driver: ComposerCaptureFixtureDriver, sink: VideoFilterCapturerDelegate) {
        self.driver = driver
        self.sink = sink
    }

    nonisolated deinit {}
}

/// Le délégué des filtres reçoit la caméra de recette comme une caméra : chaque tampon du
/// capteur devient une trame couchée, redressée par sa rotation comme celle d'un objectif.
extension VideoFilterCapturerDelegate: ComposerCaptureFixtureSink {
    nonisolated var isActive: Bool { true }

    nonisolated func inject(_ buffer: CVPixelBuffer) {
        let frame = RTCVideoFrame(
            buffer: RTCCVPixelBuffer(pixelBuffer: buffer),
            rotation: ._90,
            timeStampNs: Int64(DispatchTime.now().uptimeNanoseconds)
        )
        capturer(RTCVideoCapturer(delegate: self), didCapture: frame)
    }
}
#endif

#endif
