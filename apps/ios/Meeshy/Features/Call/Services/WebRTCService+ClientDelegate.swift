import Foundation
import AVFoundation
import os
import MeeshySDK

// MARK: - WebRTCClientDelegate

extension WebRTCService: WebRTCClientDelegate {
    // Audit P1-3 — every delegate method is `nonisolated` (because the
    // protocol is not @MainActor and the caller — P2PWebRTCClient — invokes
    // these from `DispatchQueue.main.async`, not from the MainActor
    // isolation domain). They hop to MainActor via `Task` to mutate state
    // safely.
    nonisolated func webRTCClient(_ client: any WebRTCClientProviding, didGenerateCandidate candidate: IceCandidate) {
        Task { @MainActor [weak self] in
            guard let self else { return }
            self.delegate?.webRTCService(self, didGenerateCandidate: candidate)
        }
    }

    nonisolated func webRTCClient(_ client: any WebRTCClientProviding, didChangeConnectionState state: PeerConnectionState) {
        Task { @MainActor [weak self] in
            guard let self else { return }
            self.connectionState = state
            self.delegate?.webRTCService(self, didChangeConnectionState: state)

            switch state {
            case .connected:
                // Recovered (or first connect) — cancel any pending disconnect
                // debounce so a transient blip that healed does not fire.
                self.disconnectDebounceTask?.cancel()
                self.disconnectDebounceTask = nil
                self.delegate?.webRTCServiceDidConnect(self)
            case .disconnected:
                // §3.2 — debounce: only escalate to the FSM if still
                // disconnected after the window. Transient ICE blips self-heal.
                self.scheduleDisconnectEscalation()
            case .failed, .closed:
                // Decisive — escalate immediately.
                self.disconnectDebounceTask?.cancel()
                self.disconnectDebounceTask = nil
                self.delegate?.webRTCServiceDidDisconnect(self)
            case .connecting, .new:
                // No longer in a settled-disconnected state — drop the debounce.
                self.disconnectDebounceTask?.cancel()
                self.disconnectDebounceTask = nil
            }
        }
    }

    /// §3.2 — fire `webRTCServiceDidDisconnect` only if the connection is still
    /// `.disconnected` after `disconnectDebounceSeconds`. Re-arming cancels the
    /// previous task so the window always reflects the latest `.disconnected`.
    private func scheduleDisconnectEscalation() {
        disconnectDebounceTask?.cancel()
        disconnectDebounceTask = Task { @MainActor [weak self] in
            guard let self else { return }
            guard await cancellableSleep(for: .seconds(QualityThresholds.disconnectDebounceSeconds)), !Task.isCancelled else { return }
            guard self.connectionState == .disconnected else { return }
            Logger.webrtc.info("disconnect debounce elapsed — escalating to reconnect")
            self.delegate?.webRTCServiceDidDisconnect(self)
        }
    }

    nonisolated func webRTCClient(_ client: any WebRTCClientProviding, didReceiveRemoteVideoTrack track: sending Any) {
        Logger.webrtc.info("Remote video track received")
        Task { @MainActor [weak self] in
            guard let self else { return }
            self.delegate?.webRTCService(self, didReceiveRemoteVideoTrack: track)
        }
    }

    nonisolated func webRTCClient(_ client: any WebRTCClientProviding, didReceiveRemoteAudioTrack track: sending Any) {
        Logger.webrtc.info("Remote audio track received")
    }

    nonisolated func webRTCClient(_ client: any WebRTCClientProviding, didReceiveDataChannelMessage data: Data) {
        Task { @MainActor [weak self] in
            guard let self else { return }
            self.delegate?.webRTCService(self, didReceiveTranscriptionData: data)
        }
    }

    nonisolated func webRTCClient(_ client: any WebRTCClientProviding, didChangeCameraInterruption interrupted: Bool) {
        Task { @MainActor [weak self] in
            guard let self else { return }
            self.delegate?.webRTCService(self, didChangeCameraInterruption: interrupted)
        }
    }
}
