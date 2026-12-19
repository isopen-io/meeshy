import Foundation
import AVFoundation
import os
import MeeshySDK

// MARK: - WebRTC Service Delegate

protocol WebRTCServiceDelegate: AnyObject {
    func webRTCService(_ service: WebRTCService, didGenerateCandidate candidate: IceCandidate)
    func webRTCService(_ service: WebRTCService, didChangeConnectionState state: PeerConnectionState)
    func webRTCServiceDidConnect(_ service: WebRTCService)
    func webRTCServiceDidDisconnect(_ service: WebRTCService)
    func webRTCService(_ service: WebRTCService, didChangeQualityLevel level: VideoQualityLevel, from previous: VideoQualityLevel)
    func webRTCService(_ service: WebRTCService, didReceiveRemoteVideoTrack track: Any)
    func webRTCService(_ service: WebRTCService, didReceiveTranscriptionData data: Data)
    /// Periodic stats tick (every `statsIntervalSeconds`) carrying cumulative
    /// data usage, the current quality level, and the interval packet-loss
    /// percentage (0–100) — reported to the gateway so the call-summary message
    /// can surface "data spent · network quality" and drive loss alerts.
    func webRTCService(_ service: WebRTCService, didCollectStats stats: CallStats, level: VideoQualityLevel, packetLossPercent: Double)
    /// C3 — la caméra locale a cessé (ou repris) de délivrer des frames, sur
    /// interruption de l'`AVCaptureSession`. Seul fait probant : le passage en
    /// arrière-plan n'éteint PAS la caméra quand un PiP système est actif.
    func webRTCService(_ service: WebRTCService, didChangeCameraInterruption interrupted: Bool)
}

extension WebRTCServiceDelegate {
    // Optional by default — only CallManager needs the stats tick.
    func webRTCService(_ service: WebRTCService, didCollectStats stats: CallStats, level: VideoQualityLevel, packetLossPercent: Double) {}
    func webRTCService(_ service: WebRTCService, didChangeCameraInterruption interrupted: Bool) {}
}
