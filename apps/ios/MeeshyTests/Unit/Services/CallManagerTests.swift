import XCTest
import MeeshySDK
@testable import Meeshy

// MARK: - CallState Tests

@MainActor
final class CallStateTests: XCTestCase {

    func test_idle_isNotActive() {
        XCTAssertFalse(CallState.idle.isActive)
    }

    func test_ringing_isActive() {
        XCTAssertTrue(CallState.ringing(isOutgoing: true).isActive)
        XCTAssertTrue(CallState.ringing(isOutgoing: false).isActive)
    }

    func test_connecting_isActive() {
        XCTAssertTrue(CallState.connecting.isActive)
    }

    func test_connected_isActive() {
        XCTAssertTrue(CallState.connected.isActive)
    }

    func test_ended_isNotActive() {
        XCTAssertFalse(CallState.ended(reason: .local).isActive)
        XCTAssertFalse(CallState.ended(reason: .remote).isActive)
        XCTAssertFalse(CallState.ended(reason: .rejected).isActive)
        XCTAssertFalse(CallState.ended(reason: .missed).isActive)
        XCTAssertFalse(CallState.ended(reason: .failed("error")).isActive)
        XCTAssertFalse(CallState.ended(reason: .connectionLost).isActive)
    }

    func test_equatable() {
        XCTAssertEqual(CallState.idle, CallState.idle)
        XCTAssertEqual(CallState.connecting, CallState.connecting)
        XCTAssertEqual(CallState.connected, CallState.connected)
        XCTAssertEqual(CallState.ringing(isOutgoing: true), CallState.ringing(isOutgoing: true))
        XCTAssertNotEqual(CallState.ringing(isOutgoing: true), CallState.ringing(isOutgoing: false))
        XCTAssertNotEqual(CallState.idle, CallState.connecting)
    }

    func test_offering_isActive() {
        XCTAssertTrue(CallState.offering.isActive)
    }

    func test_offering_notEqualConnecting() {
        XCTAssertNotEqual(CallState.offering, CallState.connecting)
    }

    func test_offering_notEqualRinging() {
        XCTAssertNotEqual(CallState.offering, CallState.ringing(isOutgoing: true))
    }

    // MARK: isEnded

    func test_ended_isEnded() {
        XCTAssertTrue(CallState.ended(reason: .local).isEnded)
        XCTAssertTrue(CallState.ended(reason: .remote).isEnded)
        XCTAssertTrue(CallState.ended(reason: .rejected).isEnded)
        XCTAssertTrue(CallState.ended(reason: .missed).isEnded)
        XCTAssertTrue(CallState.ended(reason: .failed("err")).isEnded)
        XCTAssertTrue(CallState.ended(reason: .connectionLost).isEnded)
    }

    func test_nonEnded_isNotEnded() {
        XCTAssertFalse(CallState.idle.isEnded)
        XCTAssertFalse(CallState.connecting.isEnded)
        XCTAssertFalse(CallState.connected.isEnded)
        XCTAssertFalse(CallState.offering.isEnded)
        XCTAssertFalse(CallState.ringing(isOutgoing: true).isEnded)
        XCTAssertFalse(CallState.ringing(isOutgoing: false).isEnded)
    }

    // MARK: isRinging

    func test_ringing_isRinging() {
        XCTAssertTrue(CallState.ringing(isOutgoing: true).isRinging)
        XCTAssertTrue(CallState.ringing(isOutgoing: false).isRinging)
    }

    func test_nonRinging_isNotRinging() {
        XCTAssertFalse(CallState.idle.isRinging)
        XCTAssertFalse(CallState.offering.isRinging)
        XCTAssertFalse(CallState.connecting.isRinging)
        XCTAssertFalse(CallState.connected.isRinging)
        XCTAssertFalse(CallState.ended(reason: .local).isRinging)
    }

    // MARK: shouldPresentFullScreenCover

    func test_shouldPresentFullScreenCover_connected_fullScreen_returnsTrue() {
        XCTAssertTrue(
            CallState.shouldPresentFullScreenCover(callState: .connected, displayMode: .fullScreen)
        )
    }

    func test_shouldPresentFullScreenCover_connected_pip_returnsFalse() {
        XCTAssertFalse(
            CallState.shouldPresentFullScreenCover(callState: .connected, displayMode: .pip)
        )
    }

    func test_shouldPresentFullScreenCover_ended_fullScreen_returnsTrue() {
        // End-of-call dismissal panel must still be visible
        XCTAssertTrue(
            CallState.shouldPresentFullScreenCover(
                callState: .ended(reason: .local), displayMode: .fullScreen)
        )
    }

    func test_shouldPresentFullScreenCover_idle_fullScreen_returnsFalse() {
        XCTAssertFalse(
            CallState.shouldPresentFullScreenCover(callState: .idle, displayMode: .fullScreen)
        )
    }

    func test_shouldPresentFullScreenCover_ringing_fullScreen_returnsTrue() {
        XCTAssertTrue(
            CallState.shouldPresentFullScreenCover(
                callState: .ringing(isOutgoing: false), displayMode: .fullScreen)
        )
    }

    func test_shouldPresentFullScreenCover_offering_pip_returnsFalse() {
        XCTAssertFalse(
            CallState.shouldPresentFullScreenCover(callState: .offering, displayMode: .pip)
        )
    }
}

// MARK: - Perfect Negotiation Role (§3.4)

@MainActor
final class PerfectNegotiationRoleTests: XCTestCase {
    // The polite peer is the lexicographically-smaller userId. The rule MUST be
    // symmetric: whichever side we view it from, exactly one peer is polite.
    func test_isPolitePeer_smallerUserId_isPolite() {
        XCTAssertTrue(CallNegotiationRules.isPolitePeer(localUserId: "aaa", remoteUserId: "bbb"))
    }

    func test_isPolitePeer_largerUserId_isImpolite() {
        XCTAssertFalse(CallNegotiationRules.isPolitePeer(localUserId: "bbb", remoteUserId: "aaa"))
    }

    func test_isPolitePeer_symmetric_exactlyOnePolite() {
        let a = "507f1f77bcf86cd799439011"
        let b = "507f1f77bcf86cd799439012"
        let aSeesItself = CallNegotiationRules.isPolitePeer(localUserId: a, remoteUserId: b)
        let bSeesItself = CallNegotiationRules.isPolitePeer(localUserId: b, remoteUserId: a)
        XCTAssertNotEqual(aSeesItself, bSeesItself, "exactly one peer must be polite")
        XCTAssertTrue(aSeesItself, "smaller id (a) is polite")
    }

    func test_isPolitePeer_missingLocalId_isImpolite() {
        XCTAssertFalse(CallNegotiationRules.isPolitePeer(localUserId: "", remoteUserId: "bbb"))
    }

    func test_isPolitePeer_missingRemoteId_isImpolite() {
        XCTAssertFalse(CallNegotiationRules.isPolitePeer(localUserId: "aaa", remoteUserId: ""))
    }

    func test_isPolitePeer_identicalIds_isImpolite() {
        // Degenerate (should not happen in a 1:1 call) — never yield blindly.
        XCTAssertFalse(CallNegotiationRules.isPolitePeer(localUserId: "same", remoteUserId: "same"))
    }
}

// MARK: - Negotiation Epoch (§3.5)

@MainActor
final class NegotiationEpochTests: XCTestCase {
    func test_isStale_olderGeneration_isStale() {
        XCTAssertTrue(CallNegotiationRules.isStaleNegotiation(incoming: 1, highWaterMark: 2))
    }

    func test_isStale_sameGeneration_isAccepted() {
        // Offer, its answer, and matching ICE all carry the same generation.
        XCTAssertFalse(CallNegotiationRules.isStaleNegotiation(incoming: 2, highWaterMark: 2))
    }

    func test_isStale_newerGeneration_isAccepted() {
        XCTAssertFalse(CallNegotiationRules.isStaleNegotiation(incoming: 3, highWaterMark: 2))
    }

    func test_isStale_firstSignal_isAccepted() {
        // Fresh call: high-water mark 0, first offer is generation 1.
        XCTAssertFalse(CallNegotiationRules.isStaleNegotiation(incoming: 1, highWaterMark: 0))
    }
}

// MARK: - WebRTC Types Tests

@MainActor
final class WebRTCTypesTests: XCTestCase {

    func test_sessionDescription_codable() throws {
        let desc = SessionDescription(type: .offer, sdp: "v=0\r\n...")
        let data = try JSONEncoder().encode(desc)
        let decoded = try JSONDecoder().decode(SessionDescription.self, from: data)
        XCTAssertEqual(decoded.type, .offer)
        XCTAssertEqual(decoded.sdp, "v=0\r\n...")
    }

    func test_iceCandidate_codable() throws {
        let candidate = IceCandidate(sdpMid: "0", sdpMLineIndex: 0, candidate: "candidate:...")
        let data = try JSONEncoder().encode(candidate)
        let decoded = try JSONDecoder().decode(IceCandidate.self, from: data)
        XCTAssertEqual(decoded.sdpMid, "0")
        XCTAssertEqual(decoded.sdpMLineIndex, 0)
        XCTAssertEqual(decoded.candidate, "candidate:...")
    }

    func test_iceCandidate_nilSdpMid() throws {
        let candidate = IceCandidate(sdpMid: nil, sdpMLineIndex: 1, candidate: "candidate:...")
        let data = try JSONEncoder().encode(candidate)
        let decoded = try JSONDecoder().decode(IceCandidate.self, from: data)
        XCTAssertNil(decoded.sdpMid)
    }

    func test_sdpType_rawValues() {
        XCTAssertEqual(SDPType.offer.rawValue, "offer")
        XCTAssertEqual(SDPType.answer.rawValue, "answer")
        XCTAssertEqual(SDPType.prAnswer.rawValue, "pranswer")
    }

    func test_defaultIceServers_hasGoogleStun() {
        let servers = IceServer.defaultServers
        XCTAssertEqual(servers.count, 5)
        XCTAssertTrue(servers[0].urls.first?.contains("stun.l.google.com") ?? false)
    }

    func test_defaultIceServers_includesIPv6Stun() {
        let servers = IceServer.defaultServers
        let hasIPv6 = servers.contains { $0.urls.contains { $0.contains("stun6.l.google.com") } }
        XCTAssertTrue(hasIPv6, "defaultServers must include stun6 for IPv6-only cellular networks")
    }

    func test_callMediaType_cases() {
        let audio = CallMediaType.audioOnly
        let video = CallMediaType.audioVideo
        XCTAssertNotNil(audio)
        XCTAssertNotNil(video)
    }

    func test_peerConnectionState_allCases() {
        let states: [PeerConnectionState] = [.new, .connecting, .connected, .disconnected, .failed, .closed]
        XCTAssertEqual(states.count, 6)
        XCTAssertEqual(PeerConnectionState.new.rawValue, "new")
        XCTAssertEqual(PeerConnectionState.connected.rawValue, "connected")
    }

    func test_webRTCError_descriptions() {
        let errors: [WebRTCError] = [
            .noPeerConnection,
            .failedToCreatePeerConnection,
            .failedToCreateSDP,
            .noCameraAvailable,
            .noCameraFormatAvailable,
            .notSupported
        ]
        for error in errors {
            XCTAssertNotNil(error.errorDescription)
            XCTAssertFalse(error.errorDescription!.isEmpty)
        }
    }
}

// MARK: - Mock WebRTC Client

nonisolated final class MockWebRTCClient: WebRTCClientProviding {
    weak var delegate: (any WebRTCClientDelegate)?
    var localVideoTrack: Any?
    var remoteVideoTrack: Any?
    let videoFilterPipeline = VideoFilterPipeline()

    var configureCallCount = 0
    var createOfferResult: Result<SessionDescription, Error> = .success(SessionDescription(type: .offer, sdp: "mock"))
    var createAnswerResult: Result<SessionDescription, Error> = .success(SessionDescription(type: .answer, sdp: "mock"))
    var disconnectCallCount = 0
    var toggleAudioCallCount = 0
    var toggleVideoCallCount = 0
    var lastAudioEnabled: Bool?
    var lastVideoEnabled: Bool?

    func configure(iceServers: [IceServer]) throws { configureCallCount += 1 }
    func updateIceServers(_ iceServers: [IceServer]) {}
    private(set) var lastNegotiationIsPolite: Bool?
    func setNegotiationRole(isPolite: Bool) { lastNegotiationIsPolite = isPolite }
    func createOffer() async throws -> SessionDescription { try createOfferResult.get() }
    func createAnswer(for offer: SessionDescription) async throws -> SessionDescription { try createAnswerResult.get() }
    func setRemoteAnswer(_ answer: SessionDescription) async throws {}
    func addIceCandidate(_ candidate: IceCandidate) async throws {}
    func startLocalMedia(type: CallMediaType) async throws {}
    func toggleAudio(_ enabled: Bool) { toggleAudioCallCount += 1; lastAudioEnabled = enabled }
    func toggleVideo(_ enabled: Bool) { toggleVideoCallCount += 1; lastVideoEnabled = enabled }
    var hasLocalVideoTrack: Bool = false
    var enableLocalVideoResult: Result<Bool, Error> = .success(true)
    var disableLocalVideoResult: Bool = true
    private(set) var enableLocalVideoCallCount = 0
    private(set) var disableLocalVideoCallCount = 0
    func enableLocalVideo() async throws -> Bool {
        enableLocalVideoCallCount += 1
        let needsRenegotiation = try enableLocalVideoResult.get()
        hasLocalVideoTrack = true
        return needsRenegotiation
    }
    func disableLocalVideo() async -> Bool {
        disableLocalVideoCallCount += 1
        hasLocalVideoTrack = false
        return disableLocalVideoResult
    }
    private(set) var applyVideoEncodingCallCount = 0
    private(set) var lastVideoEncoding: (
        maxBitrateBps: Int,
        maxFramerate: Int,
        scaleResolutionDownBy: Double,
        degradationPreference: VideoDegradationPreference
    )?
    func applyVideoEncoding(
        maxBitrateBps: Int,
        maxFramerate: Int,
        scaleResolutionDownBy: Double,
        degradationPreference: VideoDegradationPreference
    ) {
        applyVideoEncodingCallCount += 1
        lastVideoEncoding = (maxBitrateBps, maxFramerate, scaleResolutionDownBy, degradationPreference)
    }
    func switchCamera() async throws {}
    var availableCamerasResult: [CameraDeviceOption] = []
    private(set) var lastSwitchToCameraId: String?
    func availableCameras() -> [CameraDeviceOption] { availableCamerasResult }
    func switchToCamera(uniqueID: String) async throws { lastSwitchToCameraId = uniqueID }
    func getStats() async -> CallStats? { nil }
    func createDataChannel(label: String) -> Bool { false }
    func sendDataChannelMessage(_ data: Data) {}
    func disconnect() { disconnectCallCount += 1 }
    private(set) var disconnectAfterFlushingPendingSendCallCount = 0
    func disconnectAfterFlushingPendingSend() {
        disconnectAfterFlushingPendingSendCallCount += 1
        disconnect()
    }
    private(set) var restartIceCallCount = 0
    func restartIce() { restartIceCallCount += 1 }
    func applyAudioEncoding(maxBitrateBps: Int) {}
    func sendDTMF(digits: String) {}
}

@MainActor
final class MockWebRTCClientTests: XCTestCase {

    func test_mockCreateOffer_returnsConfiguredResult() async throws {
        let mock = MockWebRTCClient()
        mock.createOfferResult = .success(SessionDescription(type: .offer, sdp: "test-sdp"))
        let result = try await mock.createOffer()
        XCTAssertEqual(result.sdp, "test-sdp")
    }

    func test_mockToggleAudio_tracksCallCount() {
        let mock = MockWebRTCClient()
        mock.toggleAudio(false)
        XCTAssertEqual(mock.toggleAudioCallCount, 1)
        XCTAssertEqual(mock.lastAudioEnabled, false)
    }

    func test_mockDisconnect_updatesState() {
        let mock = MockWebRTCClient()
        mock.disconnect()
        XCTAssertEqual(mock.disconnectCallCount, 1)
    }
}

@MainActor
final class CallManagerOfferingTransitionTests: XCTestCase {

    func test_listenForParticipantJoined_setsCallStateToOffering_inSourceCode() throws {
        // This is a source-level guard against regression. The actual transition
        // is hard to test without mocking the entire WebRTC stack. We verify
        // that listenForParticipantJoined function body sets self.callState = .offering
        // (NOT .connecting) when participant-joined is received.
        let source = try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")

        guard let funcRange = source.range(of: "func listenForParticipantJoined") else {
            XCTFail("listenForParticipantJoined function not found")
            return
        }
        // Bound the search to the function body — find the next private func declaration after it
        let searchEnd = source.range(of: "private func ", range: funcRange.upperBound..<source.endIndex)?.lowerBound
                     ?? source.endIndex
        let funcBody = String(source[funcRange.lowerBound..<searchEnd])

        XCTAssertTrue(
            funcBody.contains("self.callState = .offering"),
            "listenForParticipantJoined must transition state to .offering after participant-joined. " +
            "Reference: docs/superpowers/specs/2026-05-10-calls-sota-redesign-design.md §2.2"
        )
    }

    func test_handleRemoteAnswer_transitions_offering_to_connecting() throws {
        // Source-level guard: after setRemoteDescription(answer) returns, the FSM
        // must transition .offering → .connecting (NOT remain in .offering or jump elsewhere).
        let source = try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")

        // Look for the answer subscription block OR a handleRemoteAnswer function
        let hasInSubscription = source.contains("setRemoteDescription") &&
            source.range(of: "if case .offering = self.callState") != nil

        let hasInFunction = source.range(of: "func handleRemoteAnswer") != nil &&
            source.contains("if case .offering")

        XCTAssertTrue(
            hasInSubscription || hasInFunction,
            "After setRemoteDescription(answer), CallManager must transition .offering → .connecting. " +
            "Reference: docs/superpowers/specs/2026-05-10-calls-sota-redesign-design.md §2.2"
        )
    }
}

@MainActor
final class CallManagerRTPGateTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    func test_webRTCServiceDidConnect_transitionsDirectly_perPCStateAuthority() throws {
        // §3.2 — `RTCPeerConnectionState.connected` (ICE + DTLS up) is the reliable
        // gate, so webRTCServiceDidConnect transitions to `.connected` immediately
        // for snappy UX. The OLD RTP-gate-drives-transition behaviour is removed:
        // half-open detection is now an auto-HEAL owned by the reliability monitor
        // (§5.8), not a precondition for `.connected`.
        let source = try callManagerSource()
        guard let funcRange = source.range(of: "func webRTCServiceDidConnect") else {
            XCTFail("webRTCServiceDidConnect not found")
            return
        }
        let blockEnd = source.range(of: "func webRTCServiceDidDisconnect", range: funcRange.upperBound..<source.endIndex)?.lowerBound
                    ?? source.endIndex
        let funcBody = String(source[funcRange.lowerBound..<blockEnd])

        XCTAssertTrue(
            funcBody.contains("transitionToConnected"),
            "webRTCServiceDidConnect must transition to .connected on RTCPeerConnectionState.connected (§3.2)"
        )
        XCTAssertFalse(
            funcBody.contains("startRTPGatePolling"),
            "Obsolete: the RTP gate no longer gates the .connected transition (§3.2/§5.8)"
        )
    }

    func test_reliabilityMonitor_startedAtSetup_cancelledOnEndCall() throws {
        // §5.8 — the unified reliability monitor (connecting watchdog + half-open
        // self-heal) is started during call setup and torn down on end.
        let source = try callManagerSource()
        XCTAssertTrue(
            source.contains("call.reliabilityMonitor.startReliabilityMonitor()"),
            "Reliability monitor must be started during call setup"
        )
        guard let teardown = DeclarationBodyScanner.body(containing: "fileprivate func cancelCallScopedWork()", in: source),
              let stop = DeclarationBodyScanner.body(containing: "func stopReliabilityMonitor()", in: source) else {
            return XCTFail("cancelCallScopedWork or stopReliabilityMonitor not found in the CallManager unit")
        }
        XCTAssertTrue(
            teardown.contains("reliabilityMonitor.stopReliabilityMonitor()"),
            "endCallInternal's call-scoped teardown must stop the reliability monitor"
        )
        XCTAssertTrue(
            stop.contains("reliabilityMonitorTask?.cancel()") && stop.contains("reliabilityMonitorTask = nil"),
            "stopReliabilityMonitor must cancel and release the monitor task"
        )
    }

    func test_qualityThresholds_watchdog_constants() {
        // §5.8 budgets are ordered: grace < connecting-restart < connecting-fail.
        XCTAssertLessThan(QualityThresholds.halfOpenHealGraceSeconds, QualityThresholds.connectingRestartSeconds)
        XCTAssertLessThan(QualityThresholds.connectingRestartSeconds, QualityThresholds.connectingFailSeconds)
    }

    func test_qualityThresholds_rtpGate_constants() {
        XCTAssertEqual(QualityThresholds.rtpGatePollIntervalSeconds, 2.0)
        XCTAssertEqual(QualityThresholds.rtpGateRequiredPackets, 5)
    }

    func test_callStats_inboundPacketsReceived_defaultsToZero() {
        let stats = CallStats()
        XCTAssertEqual(stats.inboundPacketsReceived, 0)
    }

    func test_callStats_inboundPacketsReceived_canBeSet() {
        let stats = CallStats(inboundPacketsReceived: 42)
        XCTAssertEqual(stats.inboundPacketsReceived, 42)
    }
}

