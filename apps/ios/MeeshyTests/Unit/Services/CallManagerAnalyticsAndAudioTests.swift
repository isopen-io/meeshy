import XCTest
import MeeshySDK
@testable import Meeshy

// MARK: - CallAnalytics emission guards

/// Guards that call analytics telemetry is correctly tracked and emitted at call end.
/// The `emitCallAnalyticsIfNeeded` method must be called before any state teardown
/// in `endCallInternal` so it can read live state (callDuration, codec, effects, etc.).
@MainActor
final class CallManagerAnalyticsTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    private func endCallInternalBody(in source: String) -> String? {
        guard let funcRange = source.range(of: "func endCallInternal") else { return nil }
        let bodyEnd = source.range(of: "\n    // MARK:", range: funcRange.upperBound..<source.endIndex)?.lowerBound
            ?? source.endIndex
        return String(source[funcRange.lowerBound..<bodyEnd])
    }

    private func emitAnalyticsBody(in source: String) -> String? {
        guard let funcRange = source.range(of: "func emitCallAnalyticsIfNeeded") else { return nil }
        let bodyEnd = source.range(of: "\n    private func ", range: funcRange.upperBound..<source.endIndex)?.lowerBound
            ?? source.endIndex
        return String(source[funcRange.lowerBound..<bodyEnd])
    }

    /// `analyticsCallInitiatedDate` must be set in `startCall` so that setup time
    /// correctly measures the interval from call initiation to first connected state.
    func test_startCall_setsAnalyticsCallInitiatedDate() throws {
        let source = try callManagerSource()
        guard let funcRange = source.range(of: "func startCall(conversationId:") else {
            XCTFail("startCall not found in CallManager.swift"); return
        }
        let bodyEnd = source.range(of: "\n    func ", range: funcRange.upperBound..<source.endIndex)?.lowerBound
            ?? source.endIndex
        let body = String(source[funcRange.lowerBound..<bodyEnd])
        XCTAssertTrue(
            body.contains("analytics.callInitiatedUptime = call.liveClock.monotonicNow"),
            "startCall must stamp analyticsCallInitiatedDate so setupTimeMs measures " +
            "the interval from initiation to first connected state."
        )
    }

    /// `analyticsCallInitiatedDate` must be set in `handleIncomingCallNotification`
    /// so that incoming call setup time is measured from ring to connected.
    func test_handleIncomingCallNotification_setsAnalyticsCallInitiatedDate() throws {
        let source = try callManagerSource()
        guard let funcRange = source.range(of: "func handleIncomingCallNotification(callId:") else {
            XCTFail("handleIncomingCallNotification not found in CallManager.swift"); return
        }
        let bodyEnd = source.range(of: "\n    func ", range: funcRange.upperBound..<source.endIndex)?.lowerBound
            ?? source.endIndex
        let body = String(source[funcRange.lowerBound..<bodyEnd])
        XCTAssertTrue(
            body.contains("analytics.callInitiatedUptime = call.liveClock.monotonicNow"),
            "handleIncomingCallNotification must stamp analyticsCallInitiatedDate so setupTimeMs " +
            "measures the interval from incoming ring to first connected state."
        )
    }

    /// `emitCallAnalyticsIfNeeded` must be called in `endCallInternal` BEFORE
    /// `callStartDate = nil` — it reads this live value.
    func test_endCallInternal_emitsAnalyticsBeforeStateReset() throws {
        let source = try callManagerSource()
        guard let body = endCallInternalBody(in: source) else {
            XCTFail("endCallInternal not found in CallManager.swift"); return
        }
        guard let analyticsIdx = body.range(of: "emitCallAnalyticsIfNeeded(reason:")?.lowerBound else {
            XCTFail("emitCallAnalyticsIfNeeded not found in endCallInternal"); return
        }
        guard let stateResetIdx = body.range(of: "callStartDate = nil")?.lowerBound else {
            XCTFail("callStartDate = nil not found in endCallInternal"); return
        }
        XCTAssertTrue(
            analyticsIdx < stateResetIdx,
            "emitCallAnalyticsIfNeeded must fire before callStartDate = nil — " +
            "analytics reads the live call state to include in the payload."
        )
    }

    /// The analytics payload must include `setupTimeMs` computed from
    /// `analyticsCallInitiatedDate`, not from `callStartDate` (which is set at
    /// connect time, not initiation time — same instant as `analyticsConnectedDate`).
    func test_emitCallAnalyticsIfNeeded_usesInitiatedDateForSetupTime() throws {
        let source = try callManagerSource()
        guard let body = emitAnalyticsBody(in: source) else {
            XCTFail("emitCallAnalyticsIfNeeded not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            source.contains("initiatedAt: callInitiatedUptime"),
            "setupTimeMs must use analyticsCallInitiatedDate (set at call initiation) — " +
            "using callStartDate would always produce 0 because it is set at the same " +
            "instant as analyticsConnectedDate (both in transitionToConnected)."
        )
        XCTAssertFalse(
            body.contains("timeIntervalSince(callStartDate"),
            "setupTimeMs must not reference callStartDate — it is set simultaneously with " +
            "analyticsConnectedDate and would always yield 0 ms setup time."
        )
    }

    /// The `emitCallAnalytics` socket call must pass `callId` in the payload so the
    /// gateway can associate the analytics with the correct call document.
    /// 2026-07-03 — the emit moved into `emitCallAnalyticsSnapshot` (shared by
    /// the periodic in_progress snapshots and the final teardown emit); the
    /// invariant survives through the delegation chain.
    func test_emitCallAnalyticsIfNeeded_passesCallIdToSocket() throws {
        let source = try callManagerSource()
        guard let body = emitAnalyticsBody(in: source) else {
            XCTFail("emitCallAnalyticsIfNeeded not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("emitCallAnalyticsSnapshot(callId: callId"),
            "The final emit must forward the current callId to the shared snapshot builder."
        )
        guard let snapshotRange = source.range(of: "private func emitCallAnalyticsSnapshot(") else {
            XCTFail("emitCallAnalyticsSnapshot not found in CallManager.swift"); return
        }
        let snapshotBody = String(source[snapshotRange.lowerBound...].prefix(2600))
        XCTAssertTrue(
            snapshotBody.contains("emitCallAnalytics(callId: callId"),
            "Analytics must be emitted via emitCallAnalytics(callId:payload:) with the " +
            "current callId so the gateway can correlate them with the call record."
        )
    }

    /// Analytics accumulators must all be reset inside `emitCallAnalyticsIfNeeded`
    /// after emission, so a subsequent call starts with a clean slate.
    func test_emitCallAnalyticsIfNeeded_resetsAllAccumulators() throws {
        let source = try callManagerSource()
        guard let body = emitAnalyticsBody(in: source) else {
            XCTFail("emitCallAnalyticsIfNeeded not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("analytics.resetAccumulators()"),
            "emitCallAnalyticsIfNeeded must reset the recorder after emission — " +
            "otherwise the next call inherits stale telemetry from the previous one."
        )
        XCTAssertTrue(
            source.contains("self = CallAnalyticsRecorder()"),
            "The recorder reset must restore the initial value, accumulator by accumulator."
        )
    }

    /// The analytics `ANALYTICS` event key must be defined in `CALL_EVENTS` in the
    /// shared TypeScript types so gateway can route the telemetry correctly.
    func test_sharedTypes_definesAnalyticsCallEvent() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("packages/shared/types/video-call.ts")
        let source = try String(contentsOf: url, encoding: .utf8)
        XCTAssertTrue(
            source.contains("ANALYTICS: 'call:analytics'"),
            "packages/shared/types/video-call.ts CALL_EVENTS must define ANALYTICS: 'call:analytics' " +
            "so the gateway can recognize and route iOS analytics payloads."
        )
    }

    // MARK: - Regression 2026-07-05: reconnectionCount must reflect the WHOLE
    // call's reconnection history, not just the live FSM retry budget.

    private func attemptReconnectionBody(in source: String) -> String? {
        guard let funcRange = source.range(of: "func attemptReconnection(escalate:") else { return nil }
        let bodyEnd = source.range(of: "\n    private func ", range: funcRange.upperBound..<source.endIndex)?.lowerBound
            ?? source.endIndex
        return String(source[funcRange.lowerBound..<bodyEnd])
    }

    private func transitionToConnectedBody(in source: String) -> String? {
        guard let funcRange = source.range(of: "func transitionToConnected() {") else { return nil }
        let bodyEnd = source.range(of: "\n    private func ", range: funcRange.upperBound..<source.endIndex)?.lowerBound
            ?? source.endIndex
        return String(source[funcRange.lowerBound..<bodyEnd])
    }

    /// `reconnectAttempt` is the live FSM retry budget (capped at
    /// `maxReconnectAttempts`, zeroed on every reconnect success) — using it
    /// directly for the "reconnectionCount" analytics field means a call that
    /// recovered from several network blips and then ended normally reports 0,
    /// identical to a trouble-free call. A separate cumulative counter must be
    /// incremented alongside it and used for the analytics field instead.
    func test_attemptReconnection_incrementsAnalyticsTotalReconnects() throws {
        let source = try callManagerSource()
        guard let body = attemptReconnectionBody(in: source) else {
            XCTFail("attemptReconnection not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("analytics.totalReconnects += 1"),
            "attemptReconnection must increment analyticsTotalReconnects alongside " +
            "reconnectAttempt, so the cumulative count survives across reconnect cycles."
        )
    }

    /// `transitionToConnected` zeroes the live `reconnectAttempt` budget on
    /// EVERY successful (re)connect — including a mid-call ICE-restart recovery,
    /// not just call start. `analyticsTotalReconnects` must NOT be reset here,
    /// or a call with multiple recoveries would only ever report its last
    /// recovery cycle's count.
    func test_transitionToConnected_doesNotResetAnalyticsTotalReconnects() throws {
        let source = try callManagerSource()
        guard let body = transitionToConnectedBody(in: source) else {
            XCTFail("transitionToConnected not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("reconnectAttempt = 0"),
            "transitionToConnected must still reset the live reconnectAttempt budget."
        )
        XCTAssertFalse(
            body.contains("analytics.totalReconnects"),
            "transitionToConnected must NOT reset analyticsTotalReconnects — it accumulates " +
            "across the whole call and is only cleared in endCallInternal."
        )
    }

    /// `analyticsTotalReconnects` must be reset only once the call has fully
    /// ended, mirroring `reconnectAttempt`'s reset in the same method.
    func test_endCallInternal_resetsAnalyticsTotalReconnects() throws {
        let source = try callManagerSource()
        guard let body = endCallInternalBody(in: source) else {
            XCTFail("endCallInternal not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("analytics.totalReconnects = 0"),
            "endCallInternal must reset analyticsTotalReconnects so the next call starts clean."
        )
    }

    /// The analytics payload's "reconnectionCount" must read the cumulative
    /// counter, not the live per-cycle FSM budget. The payload dict itself is
    /// built in `emitCallAnalyticsSnapshot` (shared by periodic in-progress
    /// snapshots and the final teardown emit — see
    /// test_emitCallAnalyticsIfNeeded_passesCallIdToSocket above), not in
    /// `emitCallAnalyticsIfNeeded` itself.
    func test_emitCallAnalyticsSnapshot_usesTotalReconnectsForReconnectionCount() throws {
        let source = try callManagerSource()
        XCTAssertTrue(
            source.contains("\"reconnectionCount\":   totalReconnects"),
            "The analytics payload must report analyticsTotalReconnects (cumulative), not " +
            "reconnectAttempt (the live, per-cycle FSM retry budget zeroed on every reconnect)."
        )
    }

    // MARK: - Regression 2026-07-08: analyticsEffectsUsed was declared and
    // serialized into every analytics payload but no call site ever inserted
    // into it, so `effectsUsed` silently reported `[]` for every call regardless
    // of which video filters were active. The quality-tick handler already polls
    // `webRTCService.videoFilters.config` once per sample (see
    // analyticsVideoFiltersUsed above) — that is the only natural hook point,
    // since the filter UI mutates the config directly via bindings with no
    // dedicated CallManager setter to intercept.

    private func didCollectStatsBody(in source: String) -> String? {
        guard let funcRange = source.range(of: "didCollectStats stats: CallStats") else { return nil }
        let bodyEnd = source.range(
            of: "\n    nonisolated static func connectionQualityLabel",
            range: funcRange.upperBound..<source.endIndex
        )?.lowerBound ?? source.endIndex
        return String(source[funcRange.lowerBound..<bodyEnd])
    }

    func test_didCollectStats_populatesAnalyticsEffectsUsedFromFilterConfig() throws {
        let source = try callManagerSource()
        guard let body = didCollectStatsBody(in: source) else {
            XCTFail("didCollectStats not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            source.contains(#"effectsUsed.insert("backgroundBlur")"#) && body.contains("backgroundBlur: filterConfig.backgroundBlurEnabled"),
            "didCollectStats must insert \"backgroundBlur\" into analyticsEffectsUsed when " +
            "filterConfig.backgroundBlurEnabled is set — otherwise the field stays empty forever."
        )
        XCTAssertTrue(
            source.contains(#"effectsUsed.insert("skinSmoothing")"#) && body.contains("skinSmoothing: filterConfig.skinSmoothingEnabled"),
            "didCollectStats must insert \"skinSmoothing\" into analyticsEffectsUsed when " +
            "filterConfig.skinSmoothingEnabled is set."
        )
        XCTAssertTrue(
            source.contains(#"effectsUsed.insert("colorFilter")"#) && body.contains("colorFilter: filterConfig.isEnabled"),
            "didCollectStats must insert \"colorFilter\" into analyticsEffectsUsed when a " +
            "color-grading preset (filterConfig.isEnabled) is active."
        )
        XCTAssertTrue(
            body.contains("activeFaceEffect.analyticsName"),
            "didCollectStats must record the active face effect preset (#8551) in analyticsEffectsUsed."
        )
    }
}

// MARK: - CXCallUpdate hasVideo on A/V toggle (audit Phase 3)

/// Verifies that `toggleVideo` reports an updated `CXCallUpdate` to CallKit after a
/// successful audio↔video transition.  Without this, the system call screen, Recents
/// list, and CarPlay continue to show the wrong media type for the remainder of the call.
@MainActor
final class CallManagerToggleVideoCXUpdateTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    /// toggleVideo must call `callProvider.reportCall(with:updated:)` with `hasVideo`
    /// set to the new value so CallKit's Recents and lock screen reflect the switch.
    func test_toggleVideo_reportsUpdatedCXCallUpdateToCallKit() throws {
        let source = try callManagerSource()
        guard let funcRange = source.range(of: "videoToggleTask = Task") else {
            XCTFail("videoToggleTask block not found in CallManager.swift"); return
        }
        let searchEnd = source.range(
            of: "func switchCamera()",
            range: funcRange.upperBound..<source.endIndex
        )?.lowerBound ?? source.endIndex
        let toggleBody = String(source[funcRange.lowerBound..<searchEnd])

        XCTAssertTrue(
            toggleBody.contains("update.hasVideo = target"),
            "toggleVideo must set update.hasVideo = target on CXCallUpdate so CallKit " +
            "shows the correct call type (audio vs video) in Recents and the lock screen."
        )
        XCTAssertTrue(
            toggleBody.contains("callProvider.reportCall(with: uuid, updated: update)"),
            "toggleVideo must call callProvider.reportCall(with:updated:) after the A/V " +
            "switch succeeds to inform CallKit of the new media type."
        )
        XCTAssertTrue(
            toggleBody.contains("callUsesCallKit"),
            "toggleVideo must guard CXCallUpdate reporting behind callUsesCallKit to avoid " +
            "calling CXProvider methods when CallKit is not active (Mac / foreground in-app calls)."
        )
    }

    /// `answerCall()` is the in-app (non-CallKit) answer path fired from
    /// `IncomingCallView` — reached precisely when `handleIncomingCallNotification` set
    /// `callUsesCallKit = false` (foreground call / iOS-app-on-Mac never calls
    /// `reportNewIncomingCall`). Without this guard, `CXAnswerCallAction` is requested
    /// against a UUID CallKit was never told about — a guaranteed-to-fail transaction
    /// on every single foreground/Mac call answer.
    func test_answerCall_guardsCXAnswerCallActionBehindCallUsesCallKit() throws {
        let source = try callManagerSource()
        guard let funcRange = source.range(of: "func answerCall()") else {
            XCTFail("answerCall() not found in CallManager.swift"); return
        }
        let searchEnd = source.range(
            of: "private func scheduleSdpOfferTimeout",
            range: funcRange.upperBound..<source.endIndex
        )?.lowerBound ?? source.endIndex
        let body = String(source[funcRange.lowerBound..<searchEnd])

        XCTAssertTrue(
            body.contains("if let uuid = activeCallUUID, callUsesCallKit {"),
            "answerCall() must guard CXAnswerCallAction behind callUsesCallKit — a foreground " +
            "in-app call (or iOS-app-on-Mac) never calls reportNewIncomingCall, so requesting " +
            "CXAnswerCallAction for its UUID is guaranteed to fail and only adds log noise."
        )
    }

    /// Same rationale as `answerCall()`: `rejectCall()` must not fire `CXEndCallAction`
    /// for a UUID CallKit never heard about.
    func test_rejectCall_guardsCXEndCallActionBehindCallUsesCallKit() throws {
        let source = try callManagerSource()
        guard let funcRange = source.range(of: "func rejectCall()") else {
            XCTFail("rejectCall() not found in CallManager.swift"); return
        }
        let searchEnd = source.range(
            of: "// MARK: - End Call",
            range: funcRange.upperBound..<source.endIndex
        )?.lowerBound ?? source.endIndex
        let body = String(source[funcRange.lowerBound..<searchEnd])

        XCTAssertTrue(
            body.contains("if let uuid = activeCallUUID, callUsesCallKit {"),
            "rejectCall() must guard CXEndCallAction behind callUsesCallKit — same rationale " +
            "as answerCall(): the UUID was never reported to CallKit for foreground/Mac calls."
        )
    }

    /// Same rationale as `answerCall()`/`rejectCall()`: `endCall()` must not fire
    /// `CXEndCallAction` for a UUID CallKit never heard about. `callUsesCallKit` is
    /// captured BEFORE `endCallInternal()` — mirroring the existing `endUUID` local
    /// capture — since `endCallInternal` may reset call-scoped state.
    func test_endCall_guardsCXEndCallActionBehindCallUsesCallKit() throws {
        let source = try callManagerSource()
        guard let funcRange = source.range(of: "func endCall()") else {
            XCTFail("endCall() not found in CallManager.swift"); return
        }
        let searchEnd = source.range(
            of: "// MARK: - System Picture-in-Picture",
            range: funcRange.upperBound..<source.endIndex
        )?.lowerBound ?? source.endIndex
        let body = String(source[funcRange.lowerBound..<searchEnd])

        XCTAssertTrue(
            body.contains("if let endUUID, endUsedCallKit {"),
            "endCall() must guard CXEndCallAction behind callUsesCallKit — same rationale as " +
            "answerCall()/rejectCall()."
        )
    }

    /// `reportIncomingVoIPCall`'s busy path (VoIP push arrives while already on a call)
    /// synthesizes an immediate reportCall — `endedAt` must be `Date()`, not `nil`.
    /// `nil` means "unknown" to CallKit and produces an inaccurate/missing Recents
    /// timestamp; every other reportCall site in the file passes `Date()`.
    func test_reportIncomingVoIPCall_busyPath_reportsCallEndedNowNotUnknown() throws {
        let source = try callManagerSource()
        guard let funcRange = source.range(of: "func reportIncomingVoIPCall(") else {
            XCTFail("reportIncomingVoIPCall not found in CallManager.swift"); return
        }
        let searchEnd = source.range(
            of: "private func checkVoIPCallFreshness",
            range: funcRange.upperBound..<source.endIndex
        )?.lowerBound ?? source.endIndex
        let body = String(source[funcRange.lowerBound..<searchEnd])

        XCTAssertFalse(
            body.contains("endedAt: nil"),
            "reportIncomingVoIPCall must never pass endedAt: nil to reportCall — nil means " +
            "'unknown' to CallKit, producing an inaccurate/missing Recents timestamp."
        )
    }

    /// `cancel()` on `videoToggleTask` is cooperative — `upgradeToVideo`/
    /// `downgradeFromVideo` never check `Task.isCancelled` mid-flight, so a rapid
    /// double-tap could otherwise run two camera/transceiver actuations
    /// concurrently and corrupt state. `toggleVideo` must serialize on the
    /// previous task's completion before starting its own actuation — the same
    /// fix already shipped in `handleHold` (CallKit hold path).
    func test_toggleVideo_serializesOnPreviousTask_beforeActuating() throws {
        let source = try callManagerSource()
        guard let funcRange = source.range(of: "func toggleVideo()") else {
            XCTFail("toggleVideo() not found in CallManager.swift"); return
        }
        let searchEnd = source.range(
            of: "func switchCamera()",
            range: funcRange.upperBound..<source.endIndex
        )?.lowerBound ?? source.endIndex
        let toggleFunc = String(source[funcRange.lowerBound..<searchEnd])

        XCTAssertTrue(
            toggleFunc.contains("let inFlight = call.videoTransitionsInFlight()"),
            "toggleVideo must capture the previous videoToggleTask before overwriting it, " +
            "so the new Task can await its completion."
        )
        XCTAssertTrue(
            toggleFunc.contains("await inFlight.settle()"),
            "toggleVideo must await the previous toggle task's completion before invoking " +
            "upgradeToVideo/downgradeFromVideo, otherwise two toggles can actuate the " +
            "camera/transceiver concurrently (cancel() alone does not stop in-flight work)."
        )
        // Regression guard: toggleVideo also must serialize with CallKit hold/unhold
        // and the network-survival controller — a hold landing exactly as a manual
        // toggle fires (or vice versa) actuates the same camera/transceiver otherwise.
        XCTAssertTrue(
            toggleFunc.contains("let inFlight = call.videoTransitionsInFlight()"),
            "toggleVideo must also capture the in-flight holdVideoTask before starting its own Task."
        )
        XCTAssertTrue(
            toggleFunc.contains("await inFlight.settle()"),
            "toggleVideo must await the previous hold task's completion too."
        )
        XCTAssertTrue(
            toggleFunc.contains("let inFlight = call.videoTransitionsInFlight()"),
            "toggleVideo must also capture the in-flight survivalVideoTask before starting its own Task."
        )
        XCTAssertTrue(
            toggleFunc.contains("await inFlight.settle()"),
            "toggleVideo must await the previous survival task's completion too."
        )
    }
}

// MARK: - Audio Session Opus alignment (audit Phase 3)

/// Verifies that `configureAudioSession` sets the preferred sample rate (48 kHz) and
/// I/O buffer duration (20 ms) that align with Opus's native codec parameters.
/// These are best-effort hints that eliminate a sample-rate conversion stage inside
/// AVFoundation and reduce packetization jitter for Opus frames.
@MainActor
final class CallManagerAudioSessionOpusAlignmentTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    private func tuningSource() -> String {
        (try? AppSourceGuard.unit("Meeshy/Features/Call/Services/WebRTC/CallAudioSessionTuning.swift")) ?? ""
    }

    private func configureAudioSessionBody(in source: String) -> String? {
        guard let funcRange = source.range(of: "func configureAudioSession()") else {
            return nil
        }
        let end = source.range(
            of: "\n    func applySpeakerRoute()",
            range: funcRange.upperBound..<source.endIndex
        )?.lowerBound ?? source.endIndex
        return String(source[funcRange.lowerBound..<end])
    }

    func test_configureAudioSession_setsPreferredSampleRate48kHz() throws {
        let source = try callManagerSource()
        guard let body = configureAudioSessionBody(in: source) else {
            XCTFail("configureAudioSession not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("CallAudioSessionTuning.applyCallPreferences(to: session.session)")
                && tuningSource().contains("setPreferredSampleRate(48_000)"),
            "configureAudioSession must request 48 kHz from AVAudioSession to avoid a " +
            "resampling stage between AVFoundation and Opus's native 48 kHz sample rate."
        )
    }

    func test_configureAudioSession_setsPreferredIOBufferDuration20ms() throws {
        let source = try callManagerSource()
        guard let body = configureAudioSessionBody(in: source) else {
            XCTFail("configureAudioSession not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("CallAudioSessionTuning.applyCallPreferences(to: session.session)")
                && tuningSource().contains("setPreferredIOBufferDuration(0.02)"),
            "configureAudioSession must request a 20 ms I/O buffer duration to match " +
            "Opus's default frame size and reduce packetization jitter."
        )
    }

    func test_didActivate_reappliesOpusAlignedAudioHints() throws {
        let source = try callManagerSource()
        guard let funcRange = source.range(of: "func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession)") else {
            XCTFail("CXProvider didActivate not found in CallManager.swift"); return
        }
        let end = source.range(
            of: "func provider(_ provider: CXProvider, didDeactivate",
            range: funcRange.upperBound..<source.endIndex
        )?.lowerBound ?? source.endIndex
        let body = String(source[funcRange.lowerBound..<end])
        XCTAssertTrue(
            body.contains("CallAudioSessionTuning.applyOpusIOHints(to: audioSession)")
                && tuningSource().contains("setPreferredSampleRate(48_000)"),
            "CXProvider.didActivate must re-apply the 48 kHz preferred sample rate after " +
            "CallKit activates the audio session (CallKit's own activation may reset it)."
        )
        XCTAssertTrue(
            body.contains("CallAudioSessionTuning.applyOpusIOHints(to: audioSession)")
                && tuningSource().contains("setPreferredIOBufferDuration(0.02)"),
            "CXProvider.didActivate must re-apply the 20 ms preferred I/O buffer duration " +
            "after CallKit activates the audio session."
        )
    }
}

// MARK: - Local SDP Failure Notifies Peer (audit fix)

/// A local SDP generation failure (createOffer/createAnswer returning nil, or the
/// remote offer never arriving before the timeout) is invisible to the peer unless
/// we explicitly emit `call:end`. Without it, the peer sits in .ringing/.connecting
/// until the gateway's CallCleanupService cron reaps the zombie call (~60s later).
/// These tests guard against regressing that notification on each local-failure path.
final class LocalSDPFailureNotifiesPeerTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    private func functionBody(of signature: String, in source: String) -> String? {
        guard let range = source.range(of: signature) else { return nil }
        let nextFunc = [
            source.range(of: "\n    func ", range: range.upperBound..<source.endIndex)?.lowerBound,
            source.range(of: "\n    private func ", range: range.upperBound..<source.endIndex)?.lowerBound,
            source.range(of: "\n    // MARK:", range: range.upperBound..<source.endIndex)?.lowerBound,
        ].compactMap { $0 }.min() ?? source.endIndex
        return String(source[range.lowerBound..<nextFunc])
    }

    func test_handleSignalOffer_createAnswerFailure_emitsCallEnd() throws {
        let source = try callManagerSource()
        guard let caller = functionBody(of: "func handleSignalOffer(callId: String, sdp: SessionDescription, generation: Int = 0) {", in: source),
              let body = functionBody(of: "func answerBufferedOffer(", in: source) else {
            XCTFail("handleSignalOffer(callId:sdp:generation:) or answerBufferedOffer not found in CallManager.swift"); return
        }
        XCTAssertTrue(caller.contains("path: .lateOffer)"), "the late offer must answer through answerBufferedOffer")
        XCTAssertTrue(
            body.contains("MessageSocketManager.shared.emitCallEnd(callId: callId)"),
            "handleSignalOffer's late-offer createAnswer failure must emit call:end — " +
            "otherwise the caller is left waiting for an answer that will never arrive."
        )
    }

    func test_answerCall_createAnswerFailure_emitsCallEnd() throws {
        let source = try callManagerSource()
        guard let caller = functionBody(of: "func answerCall() {", in: source),
              let body = functionBody(of: "func answerBufferedOffer(", in: source) else {
            XCTFail("answerCall() or answerBufferedOffer not found in CallManager.swift"); return
        }
        XCTAssertTrue(caller.contains("self.answerBufferedOffer(remoteOffer,"), "answerCall() must answer through answerBufferedOffer")
        XCTAssertTrue(
            body.contains("MessageSocketManager.shared.emitCallEnd(callId: callId)"),
            "answerCall()'s createAnswer failure and SDP-offer-timeout paths must emit " +
            "call:end — otherwise the caller is left ringing/connecting indefinitely."
        )
    }

    func test_answerCallReady_createAnswerFailure_emitsCallEnd() throws {
        let source = try callManagerSource()
        guard let caller = functionBody(of: "func answerCallReady() async {", in: source),
              let body = functionBody(of: "func answerBufferedOffer(", in: source) else {
            XCTFail("answerCallReady() or answerBufferedOffer not found in CallManager.swift"); return
        }
        XCTAssertTrue(caller.contains("self.answerBufferedOffer(remoteOffer,"), "answerCallReady() must answer through answerBufferedOffer")
        XCTAssertTrue(
            body.contains("MessageSocketManager.shared.emitCallEnd(callId: callId)"),
            "answerCallReady()'s createAnswer failure and SDP-offer-timeout paths must " +
            "emit call:end — otherwise the caller is left ringing/connecting indefinitely."
        )
    }

    func test_listenForParticipantJoined_createOfferFailure_emitsCallEnd() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "func listenForParticipantJoined(callId: String, toUserId: String, isVideo: Bool) {", in: source) else {
            XCTFail("listenForParticipantJoined(callId:toUserId:isVideo:) not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("MessageSocketManager.shared.emitCallEnd(callId: callId)"),
            "listenForParticipantJoined()'s createOffer failure must emit call:end — " +
            "the callee already joined the room and is waiting for an offer that will never arrive."
        )
    }
}

