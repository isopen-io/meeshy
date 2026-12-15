import XCTest
import MeeshySDK
@testable import Meeshy

// MARK: - DTLS-SRTP enforcement guards

/// Guards that the WebRTC peer connection is always created with DTLS-SRTP
/// mandatory. Without `DtlsSrtpKeyAgreement: true`, WebRTC falls back to
/// SDES (key negotiation in the SDP plaintext), sending media encryption keys
/// over the signaling channel — any server that routes the SDP can decrypt
/// the call audio and video.
@MainActor
final class DTLSSRTPEnforcementTests: XCTestCase {

    private func p2pClientSource() throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Call/Services/WebRTC/P2PWebRTCClient.swift")
        return try String(contentsOf: url, encoding: .utf8)
    }

    /// The peer connection must require DTLS-SRTP key agreement.
    /// A missing or `false` value silently falls back to SDES in some WebRTC
    /// builds, transmitting media keys in the SDP offer/answer.
    func test_peerConnection_requiresDTLSSRTP() throws {
        let source = try p2pClientSource()
        XCTAssertTrue(
            source.contains("\"DtlsSrtpKeyAgreement\": \"true\""),
            "P2PWebRTCClient must pass `DtlsSrtpKeyAgreement: true` in RTCMediaConstraints. " +
            "Without it, some WebRTC builds fall back to SDES key exchange — media keys are " +
            "sent in the SDP plaintext over the signaling channel."
        )
    }

    #if canImport(WebRTC)
    /// The bundle policy must be `.maxBundle` to minimize the number of transport
    /// sockets and DTLS handshakes. With fewer transports, there is less surface
    /// for downgrade attacks and the DTLS connection is established faster.
    /// Every call connection is configured by `WebRTCPeerConfiguration` (#11296).
    func test_peerConnection_useMaxBundlePolicy() {
        for transport in [CallIceTransport.all, .relayOnly] {
            XCTAssertEqual(
                WebRTCPeerConfiguration.make(iceServers: [], transport: transport).bundlePolicy, .maxBundle,
                "Every call connection must set bundlePolicy = .maxBundle to multiplex all tracks " +
                "onto a single DTLS transport — fewer handshakes, smaller attack surface."
            )
        }
    }

    /// RTCP must be multiplexed onto the RTP port (rtcpMuxPolicy = .require).
    /// Without mux, a separate DTLS transport is opened for RTCP — doubling the
    /// number of ports that need to be traversed and firewalled.
    func test_peerConnection_requiresRTCPMux() {
        for transport in [CallIceTransport.all, .relayOnly] {
            XCTAssertEqual(
                WebRTCPeerConfiguration.make(iceServers: [], transport: transport).rtcpMuxPolicy, .require,
                "Every call connection must set rtcpMuxPolicy = .require to avoid opening a separate " +
                "RTCP transport — extra ports increase NAT traversal complexity and attack surface."
            )
        }
    }
    #endif
}

// MARK: - Settle-token race guard

/// Guards the settle-token pattern in `endCallInternal` that prevents a new
/// call from being reset to `.idle` by the deferred cleanup Task of the
/// preceding call. Without the token check, the following race is possible:
///   T+0ms  call A ends → endCallInternal schedules 1.5 s idle Task
///   T+50ms new call B starts → callState = .ringing
///   T+1500ms Task fires → sees .idle candidate → resets state to .idle
///   T+1500ms BUG: call B's .ringing is clobbered → UI drops the incoming ring
@MainActor
final class SettleTokenRaceGuardTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    private func endCallInternalBody(in source: String) -> String? {
        guard let funcRange = source.range(of: "func endCallInternal") else { return nil }
        let bodyEnd = source.range(of: "\n    // MARK:", range: funcRange.upperBound..<source.endIndex)?.lowerBound
            ?? source.endIndex
        return String(source[funcRange.lowerBound..<bodyEnd])
    }

    /// `endCallInternal` must mint a fresh UUID token and assign it to `settleToken`
    /// before scheduling the deferred idle transition. The token is how the deferred
    /// Task knows whether its identity is still current when it fires.
    func test_endCallInternal_mintsAndStoresSettleToken() throws {
        let source = try callManagerSource()
        guard let body = endCallInternalBody(in: source) else {
            XCTFail("endCallInternal not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("let token = UUID()"),
            "endCallInternal must mint a UUID settle token — the deferred idle Task uses it " +
            "to detect whether a new call has taken over before the 1.5 s window expires."
        )
        XCTAssertTrue(
            body.contains("settleToken = token"),
            "endCallInternal must assign the minted token to `settleToken` so that " +
            "`resetEndedStateForNewCall` can nil it to cancel the pending idle transition."
        )
    }

    /// The deferred idle-transition Task must check that `settleToken == token`
    /// before resetting state. Without this guard, a new call that started during
    /// the 1.5 s settle window gets its state clobbered by the old Task.
    func test_settleTask_guardsOnTokenBeforeResettingToIdle() throws {
        let source = try callManagerSource()
        guard let body = endCallInternalBody(in: source) else {
            XCTFail("endCallInternal not found in CallManager.swift"); return
        }
        // The guard must appear inside the deferred Task body, so we look for
        // the token comparison AND the subsequent .idle assignment together.
        XCTAssertTrue(
            body.contains("self.settleToken == token"),
            "The deferred idle Task in endCallInternal must guard on `settleToken == token` " +
            "before transitioning to .idle — without this, a new call started within 1.5 s " +
            "has its state reset by the previous call's cleanup Task."
        )
        XCTAssertTrue(
            body.contains("self.resetEndedStateForNewCall()"),
            "The deferred Task must return to .idle through resetEndedStateForNewCall when the settle token still " +
            "matches — the one terminal cleanup that releases the last call's identity fields."
        )
    }
}

// MARK: - Multi-Device Already-Answered Dismissal

/// Source-analysis guards ensuring `call:already-answered` is handled by CallManager.
/// When a user answers an incoming call on another device, the gateway broadcasts
/// `call:already-answered` to all other sessions. Without handling this event,
/// the ringing UI stays up indefinitely on non-answering devices.
@MainActor
final class CallManagerAlreadyAnsweredTests: XCTestCase {

    func test_callManager_sourceCode_handlesAlreadyAnsweredEvent() throws {
        let source = try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")

        XCTAssertTrue(
            source.contains("already-answered") || source.contains("alreadyAnswered") || source.contains("ALREADY_ANSWERED"),
            "CallManager must handle the call:already-answered event emitted by the gateway " +
            "when this user answers the call on another device. Without it, the ringing UI " +
            "stays up indefinitely on the non-answering device."
        )
    }

    func test_callManager_sourceCode_alreadyAnswered_endsCallOrDismissesRing() throws {
        let source = try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")

        // Anchor on the SUBSCRIBER (`socket.callAlreadyAnswered`), not on the
        // first textual occurrence of "already-answered" — doc comments
        // elsewhere in the file (e.g. endRingingAnsweredElsewhere's docstring,
        // added 2026-07-03) legitimately mention the event name and would
        // hijack the analysis window (CI-only failure: the local targeted run
        // didn't include this suite).
        guard let range = source.range(of: "socket.callAlreadyAnswered") else {
            XCTFail("call:already-answered subscriber not found in CallManager.swift — required for multi-device dismissal")
            return
        }
        // Grab surrounding context
        let start = source.index(range.lowerBound, offsetBy: -200, limitedBy: source.startIndex) ?? source.startIndex
        let end = source.index(range.upperBound, offsetBy: 800, limitedBy: source.endIndex) ?? source.endIndex
        let context = String(source[start ..< end])

        let endsCall = context.contains("endCallInternal") || context.contains("callState = .ended") || context.contains("endCall")
        let dismissesRing = context.contains(".idle") || context.contains("dismiss") || context.contains("pendingIncomingCall = nil")

        XCTAssertTrue(
            endsCall || dismissesRing,
            "The call:already-answered handler must either end the call via endCallInternal " +
            "or dismiss the ringing state — it must not silently ignore the event."
        )
    }
}

// MARK: - CallState Reconnecting Tests

@MainActor
final class CallStateReconnectingTests: XCTestCase {

    func test_reconnecting_isActive() {
        XCTAssertTrue(CallState.reconnecting(attempt: 1).isActive)
        XCTAssertTrue(CallState.reconnecting(attempt: 2).isActive)
        XCTAssertTrue(CallState.reconnecting(attempt: 3).isActive)
    }

    func test_reconnecting_isNotEnded() {
        XCTAssertFalse(CallState.reconnecting(attempt: 1).isEnded)
    }

    func test_reconnecting_isNotRinging() {
        XCTAssertFalse(CallState.reconnecting(attempt: 1).isRinging)
    }

    func test_reconnecting_equatable_sameAttempt_isEqual() {
        XCTAssertEqual(CallState.reconnecting(attempt: 1), CallState.reconnecting(attempt: 1))
        XCTAssertEqual(CallState.reconnecting(attempt: 3), CallState.reconnecting(attempt: 3))
    }

    func test_reconnecting_equatable_differentAttempt_isNotEqual() {
        XCTAssertNotEqual(CallState.reconnecting(attempt: 1), CallState.reconnecting(attempt: 2))
        XCTAssertNotEqual(CallState.reconnecting(attempt: 2), CallState.reconnecting(attempt: 3))
    }

    func test_reconnecting_notEqualToConnected() {
        XCTAssertNotEqual(CallState.reconnecting(attempt: 1), CallState.connected)
    }

    func test_reconnecting_notEqualToConnecting() {
        XCTAssertNotEqual(CallState.reconnecting(attempt: 1), CallState.connecting)
    }

    func test_shouldPresentFullScreenCover_reconnecting_fullScreen_returnsTrue() {
        XCTAssertTrue(
            CallState.shouldPresentFullScreenCover(callState: .reconnecting(attempt: 1), displayMode: .fullScreen)
        )
    }

    func test_shouldPresentFullScreenCover_reconnecting_pip_returnsFalse() {
        XCTAssertFalse(
            CallState.shouldPresentFullScreenCover(callState: .reconnecting(attempt: 1), displayMode: .pip)
        )
    }

    func test_shouldPresentFullScreenCover_reconnecting_allAttempts_fullScreen_returnsTrue() {
        for attempt in 1...3 {
            XCTAssertTrue(
                CallState.shouldPresentFullScreenCover(callState: .reconnecting(attempt: attempt), displayMode: .fullScreen),
                "reconnecting(attempt: \(attempt)) must present fullscreen"
            )
        }
    }
}

// MARK: - handleRemoteEnd rawReason Mapping
//
// The former source-guard tests (CallManagerHandleRemoteEndTests) string-matched
// the `switch rawReason?.lowercased()` INSIDE handleRemoteEnd. That switch was
// extracted to the pure `CallEndReasonMapper` (2026-07-12) — so those guards
// broke on the refactor ("handleRemoteEnd switch not found"), the exact
// fragility the audit flagged. They are replaced by `CallEndReasonMapperTests`
// above, which assert the SAME variants at BEHAVIOUR (missed/no_answer/unanswered,
// rejected/declined, answeredElsewhere/answered_elsewhere → identical outcome,
// + nil/unknown default) instead of matching source text.

// MARK: - DTMF Validation

@MainActor
final class CallManagerDTMFTests: XCTestCase {

    func test_sendDTMF_validatesInput_inSourceCode() throws {
        let source = try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")

        guard let funcBody = DeclarationBodyScanner.body(containing: "func sendDTMF(digits: String)", in: source) else {
            XCTFail("sendDTMF not found in the CallManager unit"); return
        }

        XCTAssertTrue(
            funcBody.contains("guard") || funcBody.contains("allSatisfy") || funcBody.contains("CharacterSet"),
            "sendDTMF must validate that digits contain only legal DTMF characters before " +
            "forwarding to WebRTC — invalid characters cause RTCDataChannel errors"
        )
    }

    func test_sendDTMF_rejectsEmptyString_inSourceCode() throws {
        let source = try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")

        guard let funcBody = DeclarationBodyScanner.body(containing: "func sendDTMF(digits: String)", in: source) else {
            XCTFail("sendDTMF not found in the CallManager unit"); return
        }

        XCTAssertTrue(
            funcBody.contains("isEmpty"),
            "sendDTMF must guard against empty digit strings before forwarding"
        )
    }
}

// MARK: - call:force-leave Server→Client Handler

@MainActor
final class CallManagerForcedLeaveTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    func test_forcedLeave_subscriberPresent_inSetupSocketListeners() throws {
        let source = try callManagerSource()
        XCTAssertTrue(
            source.contains("callForcedLeave"),
            "setupSocketListeners must subscribe to the callForcedLeave Combine subject " +
            "so the gateway can force-remove a participant and the iOS client tears down the call"
        )
    }

    func test_forcedLeave_guardsOnCurrentCallId() throws {
        let source = try callManagerSource()
        guard let subRange = source.range(of: "callForcedLeave") else {
            XCTFail("callForcedLeave subscription not found in CallManager.swift"); return
        }
        let window = String(source[subRange.lowerBound..<min(source.index(subRange.upperBound, offsetBy: 400), source.endIndex)])
        XCTAssertTrue(
            window.contains("currentCallId"),
            "callForcedLeave handler must guard on currentCallId to discard stale events " +
            "from a previous call cycle that arrive after state reset"
        )
    }

    func test_forcedLeave_callsEndCallInternal_withRemoteReason() throws {
        let source = try callManagerSource()
        guard let subRange = source.range(of: "callForcedLeave") else {
            XCTFail("callForcedLeave subscription not found in CallManager.swift"); return
        }
        let sinkEnd = source.range(of: ".store(in: &cancellables)", range: subRange.upperBound..<source.endIndex)?.upperBound ?? source.endIndex
        let block = String(source[subRange.lowerBound..<sinkEnd])
        XCTAssertTrue(
            block.contains("endCallInternal"),
            "callForcedLeave handler must call endCallInternal to tear down the WebRTC session"
        )
        XCTAssertTrue(
            block.contains(".remote"),
            "callForcedLeave handler must end with reason .remote (the gateway is the remote actor " +
            "initiating the force-remove, not the local user)"
        )
    }

    func test_forcedLeave_reportsCallKitEndedOnActiveCall() throws {
        let source = try callManagerSource()
        guard let subRange = source.range(of: "callForcedLeave") else {
            XCTFail("callForcedLeave subscription not found in CallManager.swift"); return
        }
        let sinkEnd = source.range(of: ".store(in: &cancellables)", range: subRange.upperBound..<source.endIndex)?.upperBound ?? source.endIndex
        let block = String(source[subRange.lowerBound..<sinkEnd])
        XCTAssertTrue(
            block.contains("reportCall") && block.contains("activeCallUUID"),
            "callForcedLeave handler must report the call as ended to CallKit via " +
            "callProvider.reportCall(with:endedAt:reason:) so the system call-ended UI appears"
        )
    }

    /// `currentCallId` survit 1,5 s (12 s avec « Réessayer ») à la fin d'un appel :
    /// un `call:force-leave` arrivé dans cette fenêtre relançait tout le démontage
    /// (raison écrasée, analytics renvoyées, résumé réécrit, session audio coupée
    /// sous un message vocal). Même garde que `handleRemoteEnd`.
    func test_forcedLeave_ignoredOnceCallAlreadyEnded() throws {
        let source = try callManagerSource()
        guard let subRange = source.range(of: "socket.callForcedLeave") else {
            XCTFail("callForcedLeave subscription not found in CallManager.swift"); return
        }
        let sinkEnd = source.range(of: ".store(in: &cancellables)", range: subRange.upperBound..<source.endIndex)?.upperBound ?? source.endIndex
        let block = String(source[subRange.lowerBound..<sinkEnd])
        XCTAssertTrue(
            block.contains("CallReliabilityPolicy.shouldProcessRemoteEnd"),
            "callForcedLeave doit passer par shouldProcessRemoteEnd (ignore un appel déjà terminé)"
        )
    }

    func test_shouldProcessRemoteEnd_rejectsEndedCall_acceptsLiveOne() {
        XCTAssertFalse(CallReliabilityPolicy.shouldProcessRemoteEnd(
            currentCallId: "c1", incomingCallId: "c1", callState: .ended(reason: .local)))
        XCTAssertTrue(CallReliabilityPolicy.shouldProcessRemoteEnd(
            currentCallId: "c1", incomingCallId: "c1", callState: .connected))
    }
}

// MARK: - CallForcedLeaveData Decodable

final class CallForcedLeaveDataTests: XCTestCase {

    func test_decode_withCallIdAndReason_succeeds() throws {
        let json = """
        {"callId":"abc123","reason":"admin_removed"}
        """.data(using: .utf8)!
        let event = try JSONDecoder().decode(CallForcedLeaveData.self, from: json)
        XCTAssertEqual(event.callId, "abc123")
        XCTAssertEqual(event.reason, "admin_removed")
    }

    func test_decode_withMissingReason_succeeds() throws {
        let json = """
        {"callId":"abc123"}
        """.data(using: .utf8)!
        let event = try JSONDecoder().decode(CallForcedLeaveData.self, from: json)
        XCTAssertEqual(event.callId, "abc123")
        XCTAssertNil(event.reason)
    }
}

// MARK: - CallManager.formatDuration (pure helper)

/// `formatDuration` was extracted as a `nonisolated static` so it is testable
/// without touching `callDuration` (which is `private(set)`). These tests also
/// act as a regression guard against the pre-fix bug where calls ≥ 1 hour were
/// shown as "65:00" instead of "1:05:00".
@MainActor
final class CallManagerFormatDurationTests: XCTestCase {

    /// Les graphies épinglées ci-dessous (« 00:00 », « 1:05:03 ») sont celles
    /// d'une locale à chiffres latins. Depuis que le formateur passe par la
    /// locale — c'était le défaut : « 02:05 » s'écrivait en chiffres latins
    /// jusque dans une interface arabe — la juger sur `.current` reviendrait à
    /// juger celle du simulateur (leçon 234i). Ce qui est épinglé ici est la
    /// FORME de l'horloge d'appel ; la variance de locale l'est chez
    /// `LocalizedNumberTests`.
    private let latin = Locale(identifier: "en_US")

    func test_formatDuration_zero_showsDoubleZero() {
        XCTAssertEqual(CallManager.formatDuration(0, locale: latin), "00:00")
    }

    func test_formatDuration_oneSecond_showsZeroZeroZeroOne() {
        XCTAssertEqual(CallManager.formatDuration(1, locale: latin), "00:01")
    }

    func test_formatDuration_59seconds_noLeadingMinute() {
        XCTAssertEqual(CallManager.formatDuration(59, locale: latin), "00:59")
    }

    func test_formatDuration_oneMinute_showsZeroOneZeroZero() {
        XCTAssertEqual(CallManager.formatDuration(60, locale: latin), "01:00")
    }

    func test_formatDuration_90seconds_showsOneMinute30Seconds() {
        XCTAssertEqual(CallManager.formatDuration(90, locale: latin), "01:30")
    }

    func test_formatDuration_59Minutes59Seconds_maxSubHour() {
        XCTAssertEqual(CallManager.formatDuration(3599, locale: latin), "59:59")
    }

    func test_formatDuration_exactlyOneHour_showsHHMMSS() {
        // Pre-fix: was "60:00"; post-fix: "1:00:00"
        XCTAssertEqual(CallManager.formatDuration(3600, locale: latin), "1:00:00")
    }

    func test_formatDuration_oneHourFiveMinutes_showsHHMMSS() {
        // Pre-fix: was "65:00"; post-fix: "1:05:00"
        XCTAssertEqual(CallManager.formatDuration(3900, locale: latin), "1:05:00")
    }

    func test_formatDuration_twoHours_showsHHMMSS() {
        XCTAssertEqual(CallManager.formatDuration(7200, locale: latin), "2:00:00")
    }

    func test_formatDuration_twoHours30MinutesAndSomeSeconds() {
        // 2h 30m 45s = 9045s
        XCTAssertEqual(CallManager.formatDuration(9045, locale: latin), "2:30:45")
    }

    func test_formatDuration_oneHour59Minutes59Seconds() {
        // 7199 = 1*3600 + 59*60 + 59
        XCTAssertEqual(CallManager.formatDuration(7199, locale: latin), "1:59:59")
    }

    func test_formatDuration_fractionalSecondsAreTruncated() {
        // 90.9 seconds → 01:30 (truncate, not round)
        XCTAssertEqual(CallManager.formatDuration(90.9, locale: latin), "01:30")
    }

    func test_formatDuration_subHour_doesNotShowHours() {
        // Ensure < 1 h keeps the compact MM:SS format
        let result = CallManager.formatDuration(3599, locale: latin)
        XCTAssertFalse(result.contains(":") && result.split(separator: ":").count == 3,
                       "sub-hour duration must use MM:SS not HH:MM:SS; got \(result)")
    }

    func test_formatDuration_oneHour_usesThreeComponents() {
        let result = CallManager.formatDuration(3600, locale: latin)
        XCTAssertEqual(result.split(separator: ":").count, 3,
                       "≥1 h duration must use H:MM:SS format; got \(result)")
    }

    func test_formatDuration_minutesAndSecondsArePaddedToTwoDigits() {
        // 1h 5m 3s → "1:05:03" (not "1:5:3")
        XCTAssertEqual(CallManager.formatDuration(3600 + 5 * 60 + 3, locale: latin), "1:05:03")
    }
}

// MARK: - Proximity Monitoring Source Audit

/// Verifies that `updateProximityMonitoring` is correctly wired to both
/// `callState` and `isVideoEnabled`, that the condition is right — monitoring
/// is ON only while the call UI is audio-only (`isVideoUIActive`, not the
/// local-only `isVideoEnabled`) — and that the two sites which change the
/// REMOTE video state re-evaluate it, exactly like the sibling
/// `updateAudioSessionModeForCurrentVideoState()` already does.
@MainActor
final class CallManagerProximityMonitoringTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    func test_updateProximityMonitoring_isCalledFromCallStateDidSet() throws {
        let source = try callManagerSource()
        guard let didSetRange = source.range(of: "var callState: CallState") else {
            XCTFail("callState property not found"); return
        }
        let afterCallState = String(source[didSetRange.upperBound...])
        guard let didSetBlock = afterCallState.range(of: "didSet") else {
            XCTFail("callState didSet not found"); return
        }
        let nextProp = afterCallState.range(of: "\n    @Published", range: didSetBlock.upperBound..<afterCallState.endIndex)?.lowerBound
            ?? afterCallState.endIndex
        let block = String(afterCallState[didSetBlock.lowerBound..<nextProp])
        XCTAssertTrue(
            block.contains("updateProximityMonitoring()"),
            "callState.didSet must call updateProximityMonitoring() so the sensor is " +
            "disabled when a call ends and enabled when a call becomes active"
        )
    }

    func test_updateProximityMonitoring_isCalledFromIsVideoEnabledDidSet() throws {
        let source = try callManagerSource()
        guard let videoDidSetRange = source.range(of: "var isVideoEnabled: Bool") else {
            XCTFail("isVideoEnabled property not found"); return
        }
        let after = String(source[videoDidSetRange.upperBound...])
        guard let didSet = after.range(of: "didSet") else {
            XCTFail("isVideoEnabled didSet not found"); return
        }
        let nextBrace = after.range(of: "}", range: didSet.upperBound..<after.endIndex)?.upperBound ?? after.endIndex
        let block = String(after[didSet.lowerBound..<nextBrace])
        XCTAssertTrue(
            block.contains("updateProximityMonitoring()"),
            "isVideoEnabled.didSet must call updateProximityMonitoring() so the sensor " +
            "transitions correctly between audio-only and video modes"
        )
    }

    func test_updateProximityMonitoring_enablesOnlyForAudioOnlyActiveCall() throws {
        let source = try callManagerSource()
        guard let fnRange = source.range(of: "func updateProximityMonitoring()") else {
            XCTFail("updateProximityMonitoring not found"); return
        }
        let after = String(source[fnRange.upperBound...])
        guard let bodyEnd = after.range(of: "\n    }") else {
            XCTFail("updateProximityMonitoring body end not found"); return
        }
        let body = String(after[after.startIndex..<bodyEnd.upperBound])
        guard let predicateLine = body.components(separatedBy: "\n").first(where: { $0.contains("let shouldMonitor") }) else {
            XCTFail("shouldMonitor predicate line not found"); return
        }
        XCTAssertTrue(
            predicateLine.contains("callState.isActive") && predicateLine.contains("isVideoUIActive"),
            "updateProximityMonitoring must gate on `callState.isActive && !isVideoUIActive` — " +
            "a REMOTE-only video escalation (isVideoEnabled stays false locally) must also " +
            "disarm the sensor, not just a local camera toggle"
        )
        XCTAssertFalse(
            predicateLine.contains("!isVideoEnabled"),
            "the predicate must not regress to gating on the local-only `isVideoEnabled` — " +
            "that leaves proximity monitoring armed for the entire duration of a call where " +
            "only the REMOTE peer's camera is on, blanking the screen and eating touch input"
        )
        XCTAssertTrue(
            body.contains("isProximityMonitoringEnabled"),
            "updateProximityMonitoring must write to UIDevice.current.isProximityMonitoringEnabled"
        )
    }

    func test_updateProximityMonitoring_isCalledWhenRemoteVideoToggleReceived() throws {
        let source = try callManagerSource()
        // #8063 — le partage d'écran (`"screen"`) partage la branche vidéo :
        // il fait basculer la même visibilité du flux distant.
        guard let caseRange = source.range(of: "case \"video\", \"screen\":") else {
            XCTFail("callMediaToggled \"video\" case not found"); return
        }
        let after = String(source[caseRange.upperBound...])
        guard let nextCase = after.range(of: "case \"audio\":") else {
            XCTFail("callMediaToggled \"audio\" case not found"); return
        }
        let block = String(after[after.startIndex..<nextCase.lowerBound])
        XCTAssertTrue(
            block.contains("call.screenShare.applyRemoteCamera(enabled: event.enabled)"),
            "sanity: expected to be scoped to the callMediaToggled video branch"
        )
        XCTAssertTrue(
            block.contains("updateProximityMonitoring()"),
            "the callMediaToggled \"video\" branch must call updateProximityMonitoring() " +
            "alongside updateAudioSessionModeForCurrentVideoState() — a remote camera toggle " +
            "flips isVideoUIActive and the sensor must be re-armed/disarmed to match"
        )
    }

    func test_updateProximityMonitoring_isCalledWhenRemoteVideoTrackFirstArrives() throws {
        let source = try callManagerSource()
        guard let fnRange = source.range(of: "didReceiveRemoteVideoTrack track: Any) {") else {
            XCTFail("didReceiveRemoteVideoTrack handler not found"); return
        }
        let after = String(source[fnRange.upperBound...])
        guard let ifRange = after.range(of: "if !wasVideoUIActive && self.isVideoUIActive {") else {
            XCTFail("wasVideoUIActive re-evaluation guard not found"); return
        }
        let afterIf = String(after[ifRange.upperBound...])
        guard let blockEnd = afterIf.range(of: "\n            }") else {
            XCTFail("guard block end not found"); return
        }
        let block = String(afterIf[afterIf.startIndex..<blockEnd.upperBound])
        XCTAssertTrue(
            block.contains("updateAudioSessionModeForCurrentVideoState()"),
            "sanity: expected to be scoped to the wasVideoUIActive transition guard"
        )
        XCTAssertTrue(
            block.contains("updateProximityMonitoring()"),
            "didReceiveRemoteVideoTrack must call updateProximityMonitoring() next to " +
            "updateAudioSessionModeForCurrentVideoState() — the first remote video frame on an " +
            "audio-started call flips isVideoUIActive and must disarm the sensor"
        )
    }
}

// MARK: - Route Change Default Branch Audit

/// Verifies that the `default:` branch of `handleAudioRouteChange` calls
/// `applySpeakerRoute()`. The default case handles wakeFromSleep, categoryChange,
/// and other OS-driven transitions — all require re-applying the speaker route
/// because iOS may silently reset the output port during these transitions.
@MainActor
final class CallManagerRouteChangeDefaultTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    private func routeChangeBody(in source: String) -> String? {
        guard let fnRange = source.range(of: "private func handleAudioRouteChange(reasonRaw:") else { return nil }
        let after = source[fnRange.upperBound...]
        guard let endRange = after.range(of: "\n    }") else { return nil }
        return String(after[after.startIndex..<endRange.upperBound])
    }

    func test_handleAudioRouteChange_default_callsApplySpeakerRoute() throws {
        let source = try callManagerSource()
        guard let body = routeChangeBody(in: source) else {
            XCTFail("handleAudioRouteChange not found"); return
        }
        guard let defaultRange = body.range(of: "default:") else {
            XCTFail("default: case not found in handleAudioRouteChange"); return
        }
        let afterDefault = String(body[defaultRange.upperBound...])
        // The closing `}` of the switch ends the default case.
        let endOfDefault = afterDefault.range(of: "\n        }")?.lowerBound ?? afterDefault.endIndex
        let defaultBlock = String(afterDefault[afterDefault.startIndex..<endOfDefault])
        XCTAssertTrue(
            defaultBlock.contains("applySpeakerRoute()"),
            "handleAudioRouteChange default: must call applySpeakerRoute() to handle " +
            "wakeFromSleep, categoryChange, and other OS-driven route transitions that " +
            "reset the output port without a specific case"
        )
    }

    func test_handleAudioRouteChange_hasDefaultCase_coveringWakeFromSleep() throws {
        let source = try callManagerSource()
        guard let body = routeChangeBody(in: source) else {
            XCTFail("handleAudioRouteChange not found"); return
        }
        XCTAssertTrue(
            body.contains("default:"),
            "handleAudioRouteChange must have a default: case to handle wakeFromSleep " +
            "and other non-explicit route change reasons"
        )
    }
}

