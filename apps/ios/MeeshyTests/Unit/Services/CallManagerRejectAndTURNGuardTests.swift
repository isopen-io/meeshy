import XCTest
import MeeshySDK
@testable import Meeshy

// MARK: - rejectPendingCall guard

@MainActor
final class RejectPendingCallTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    private func functionBody(of signature: String, in source: String) -> String? {
        guard let range = source.range(of: signature) else { return nil }
        let nextFunc = [
            source.range(of: "\n    func ", range: range.upperBound..<source.endIndex)?.lowerBound,
            source.range(of: "\n    private func ", range: range.upperBound..<source.endIndex)?.lowerBound,
            source.range(of: "\n    public func ", range: range.upperBound..<source.endIndex)?.lowerBound,
            source.range(of: "\n    // MARK:", range: range.upperBound..<source.endIndex)?.lowerBound,
        ].compactMap { $0 }.min() ?? source.endIndex
        return String(source[range.lowerBound..<nextFunc])
    }

    func test_rejectPendingCall_guardsPendingCallExists() throws {
        // If no pending call is present, rejectPendingCall() must be a no-op.
        // Without this guard, calling rejectPendingCall() with no pendingIncomingCall
        // would attempt to emit a call:end for a nil callId, sending garbage to the gateway.
        let source = try callManagerSource()
        guard let body = functionBody(of: "func rejectPendingCall()", in: source) else {
            XCTFail("rejectPendingCall() not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("let pending = call.pendingIncomingCall"),
            "rejectPendingCall() must guard `pendingIncomingCall != nil` before emitting — " +
            "calling it when no pending call exists must be a no-op."
        )
    }

    func test_rejectPendingCall_emitsCallRejectWithPendingCallId() throws {
        // rejectPendingCall() must emit call:end via emitCallReject so the gateway
        // tears down the pending call session AND records reason=rejected —
        // a plain emitCallEnd pre-answer resolves to `missed`, sending a false
        // "missed call" notification to the very user who just declined (2026-07-12).
        let source = try callManagerSource()
        guard let body = functionBody(of: "func rejectPendingCall()", in: source) else {
            XCTFail("rejectPendingCall() not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("emitCallReject(callId: pending.callId)"),
            "rejectPendingCall() must call emitCallReject(callId: pending.callId) — " +
            "the gateway needs call:end {reason: rejected} to tear down the waiting call, " +
            "notify the peer, and record the decline as rejected (not missed)."
        )
    }

    func test_rejectPendingCall_clearsPendingIncomingCall() throws {
        // After rejection, pendingIncomingCall must be cleared so a subsequent
        // incoming call is not mistakenly treated as a waiting call.
        let source = try callManagerSource()
        guard let body = functionBody(of: "func rejectPendingCall()", in: source) else {
            XCTFail("rejectPendingCall() not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("pendingIncomingCall = nil"),
            "rejectPendingCall() must set pendingIncomingCall = nil after rejection — " +
            "leaving it set would incorrectly show a waiting-call banner for a call that was rejected."
        )
    }

    func test_rejectPendingCall_dismissesCallWaitingBanner() throws {
        // After rejection, the call waiting banner must be hidden so the UI
        // does not continue to show a dismissed call.
        let source = try callManagerSource()
        guard let body = functionBody(of: "func rejectPendingCall()", in: source) else {
            XCTFail("rejectPendingCall() not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("showCallWaitingBanner = false"),
            "rejectPendingCall() must set showCallWaitingBanner = false after rejection — " +
            "the call waiting banner must be hidden once the pending call is dismissed."
        )
    }

    func test_rejectPendingCall_emitCallReject_beforeClearingPending() throws {
        // emitCallReject must happen before pendingIncomingCall is cleared so the callId
        // is still available when the socket event fires. Reversing this order would
        // emit call:end with a nil/stale callId.
        let source = try callManagerSource()
        guard let body = functionBody(of: "func rejectPendingCall()", in: source) else {
            XCTFail("rejectPendingCall() not found in CallManager.swift"); return
        }
        guard let emitRange = body.range(of: "emitCallReject(callId: pending.callId)"),
              let clearRange = body.range(of: "pendingIncomingCall = nil") else {
            XCTFail("Expected emitCallReject and pendingIncomingCall = nil in rejectPendingCall()"); return
        }
        XCTAssertLessThan(
            emitRange.lowerBound,
            clearRange.lowerBound,
            "rejectPendingCall() must emit call:end (reject) BEFORE clearing pendingIncomingCall — " +
            "callId must still be available when the socket emit fires."
        )
    }

    func test_sdkEmitCallReject_emitsCallEndWithRejectedReason() throws {
        // Closes the loop on the two guards above: emitCallReject is only a valid
        // substitute for emitCallEnd if it actually emits `call:end` — carrying
        // reason=rejected so the gateway records the decline as rejected, not missed
        // (parity with Android emitEnd(callId, reason) and web handleRejectCall).
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("packages/MeeshySDK/Sources/MeeshySDK/Sockets")
        let source = try ["MessageSocketManager.swift", "MessageSocketManager+CallSignaling.swift", "MessageSocketProviding.swift"]
            .map { try String(contentsOf: url.appendingPathComponent($0), encoding: .utf8) }
            .joined(separator: "\n")
        guard let body = functionBody(of: "func emitCallReject(callId: String)", in: source) else {
            XCTFail("emitCallReject(callId:) not found in MessageSocketManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("\"call:end\""),
            "emitCallReject must emit the call:end event — the gateway tears the call down on call:end."
        )
        XCTAssertTrue(
            body.contains("\"rejected\""),
            "emitCallReject must carry reason=rejected — without it the gateway resolves a " +
            "pre-answer end to `missed` and notifies the decliner of a call they just refused."
        )
    }
}

// MARK: - Lock-screen decline = reject (§arc reject 2026-07-12)

/// A CallKit `CXEndCallAction` on an INCOMING ringing call is the lock-screen
/// « Refuser » button — the single decline path for background calls. It routes
/// through `endCall()`, not `rejectCall()`: without a dedicated branch there,
/// the end reaches the gateway without reason=rejected, the server resolves the
/// pre-answer end to `missed`, and the decliner gets the false "missed call"
/// notification the reject arc just eliminated on every other path.
final class EndCallLockScreenDeclineTests: XCTestCase {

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

    func test_endCall_detectsPreAnswerIncomingDecline() throws {
        // endCall() must distinguish a pre-answer INCOMING call (lock-screen
        // decline via CXEndCallAction) from a regular hang-up.
        let source = try callManagerSource()
        guard let body = functionBody(of: "func endCall()", in: source) else {
            XCTFail("endCall() not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains(".ringing(isOutgoing: false)"),
            "endCall() must detect the pre-answer incoming state — a CXEndCallAction " +
            "on a ringing incoming call is the lock-screen decline, not a hang-up."
        )
    }

    func test_endCall_declineBranchEmitsCallReject() throws {
        // The decline branch must emit call:end {reason: rejected} via
        // emitCallReject — a plain end resolves to `missed` server-side.
        let source = try callManagerSource()
        guard let body = functionBody(of: "func endCall()", in: source) else {
            XCTFail("endCall() not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("emitCallReject(callId:"),
            "endCall() must route the pre-answer incoming decline through " +
            "emitCallReject — otherwise the lock-screen decline resolves to `missed` " +
            "and the decliner is notified of a call they just refused."
        )
    }

    func test_endCall_declineEmit_beforeEndCallInternal() throws {
        // The reject emit must fire BEFORE endCallInternal tears down local
        // state — mirroring the emit-then-teardown order of the regular path.
        let source = try callManagerSource()
        guard let body = functionBody(of: "func endCall()", in: source) else {
            XCTFail("endCall() not found in CallManager.swift"); return
        }
        guard let emitRange = body.range(of: "emitCallReject(callId:"),
              let teardownRange = body.range(of: "endCallInternal(") else {
            XCTFail("Expected emitCallReject and endCallInternal in endCall()"); return
        }
        XCTAssertLessThan(
            emitRange.lowerBound,
            teardownRange.lowerBound,
            "endCall() must emit the reject BEFORE endCallInternal — teardown clears " +
            "the identifiers the emit needs."
        )
    }

    func test_endCall_declineTeardownCarriesRejectedReason() throws {
        // Local teardown must record .rejected (journal/analytics coherence with
        // rejectCall) instead of .local when the end is a decline.
        let source = try callManagerSource()
        guard let body = functionBody(of: "func endCall()", in: source) else {
            XCTFail("endCall() not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains(".rejected"),
            "endCall()'s decline branch must pass .rejected to endCallInternal — " +
            "the decliner's own journal must not label a refusal as a local hang-up."
        )
    }
}

// MARK: - Deferred reject reconciliation (§arc reject 2026-07-12, parité Android DeclinedCallStore)

/// A decline while the socket is down (VoIP push wakes the app cold, the user
/// declines within seconds — before the socket handshake lands) must NOT be
/// dropped: the caller would keep ringing the full 60 s window and the server
/// would resolve `missed`. Android defers via DeclinedCallStore and drains on
/// connect; iOS already defers plain hang-ups via pendingEndReconciliations
/// (armPendingEndReconciliation) — the reject path must ride the same
/// mechanism, reason included.
final class RejectDeferredReconciliationTests: XCTestCase {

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

    func test_emitCallReject_defersWhenSocketDown() throws {
        // The private reject helper must mirror emitCallEndReliably's socket-down
        // deferral — an emit into a dead socket is silently dropped by the SDK.
        let source = try callManagerSource()
        guard let body = functionBody(of: "func emitCallReject(callId: String)", in: source) else {
            XCTFail("emitCallReject(callId:) not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("guard MessageSocketManager.shared.isConnected"),
            "emitCallReject must defer when the socket is down — a dropped reject leaves " +
            "the caller ringing 60 s and the server resolving `missed`."
        )
        XCTAssertTrue(
            body.contains("armPendingEndReconciliation(callId: callId, reason: \"rejected\")"),
            "the deferred reject must be remembered (with reason: \"rejected\") via " +
            "armPendingEndReconciliation so the connectionState observer replays it on reconnect."
        )
    }

    func test_emitCallReject_usesAtLeastOnceWithAck_notFireAndForget() throws {
        // 2026-08-11: the socket-down guard above only protects the "socket is
        // OBSERVABLY disconnected" case. A socket that LOOKS connected at the
        // moment of decline can still drop the emit in flight — a blip that
        // self-heals before connectionState ever publishes the disconnect. The
        // decliner has already torn down locally (endCallInternal ran before
        // this call), so a silently-dropped reject leaves the caller ringing
        // until the gateway's own timeout, which resolves to `missed` — the
        // exact mislabel the arc reject 2026-07-12 fix eliminated on every
        // OTHER decline path. Mirrors emitCallEndReliably's ACK'd-with-fallback
        // shape (§6.3 precedent: test_emitCallOffer_usesAtLeastOnceWithAck_notFireAndForget).
        let source = try callManagerSource()
        guard let body = functionBody(of: "func emitCallReject(callId: String)", in: source) else {
            XCTFail("emitCallReject(callId:) not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("emitCallRejectWithAck"),
            "emitCallReject must await the ACK'd reject path — a plain fire-and-forget " +
            "emit gives no signal that the gateway ever received it."
        )
        XCTAssertTrue(
            body.contains("if !acked"),
            "emitCallReject must branch on ACK failure, mirroring emitCallEndReliably."
        )
        XCTAssertTrue(
            body.contains("MessageSocketManager.shared.emitCallReject(callId: callId)"),
            "on ACK failure, emitCallReject must still emit the fire-and-forget fallback — " +
            "the gateway's end handler is idempotent, a duplicate is a no-op."
        )
        let rejectedReasonCount = body.components(separatedBy: "armPendingEndReconciliation(callId: callId, reason: \"rejected\")").count - 1
        XCTAssertEqual(
            rejectedReasonCount, 2,
            "emitCallReject must arm the reconciliation with reason: \"rejected\" on BOTH the " +
            "socket-down guard AND the ACK-failure fallback — an unacked-but-emitted reject needs " +
            "replay too, or the caller keeps ringing until the gateway's own timeout mislabels it `missed`."
        )
    }

    func test_reconnectReplay_preservesRejectedReason() throws {
        // The reconnect observer must replay a deferred DECLINE as a reject —
        // replaying it as a plain end would resurrect the `missed` mislabel the
        // reject arc eliminated.
        let source = try callManagerSource()
        XCTAssertTrue(
            source.contains("call.emitCallReject(callId: entry.callId)"),
            "the connectionState reconciliation must route a deferred reject through " +
            "emitCallReject(callId:) — a plain replay loses reason=rejected."
        )
    }

    func test_reconnectReplay_replaysEveryPendingEntry_notJustOne() throws {
        // Audit gateway-calls (2026-08-15): pendingEndReconciliations is an
        // ARRAY precisely so a second deferred hang-up/decline does not
        // silently overwrite a first one still awaiting replay — mirrors the
        // pendingIncomingCall single-slot bug fixed at
        // rejectSupersededPendingCall (Vague 87).
        let source = try callManagerSource()
        XCTAssertTrue(
            source.contains("var pendingEndReconciliations: [(callId: String, reason: String?)] = []"),
            "the pending reconciliation store must be an array, not a single scalar slot — " +
            "a second deferred call must not silently drop a first one still awaiting replay."
        )
        XCTAssertTrue(
            source.contains("for entry in pending"),
            "the reconnect observer must iterate and replay EVERY pending entry, not just one."
        )
    }

    func test_rejectPendingCall_routesThroughDeferralCapableHelper() throws {
        // rejectPendingCall must use the private helper (deferral-capable), not
        // the SDK singleton directly — a direct emit bypasses the socket-down path.
        let source = try callManagerSource()
        guard let body = functionBody(of: "func rejectPendingCall()", in: source) else {
            XCTFail("rejectPendingCall() not found in CallManager.swift"); return
        }
        XCTAssertFalse(
            body.contains("MessageSocketManager.shared.emitCallReject"),
            "rejectPendingCall must not call the SDK emitCallReject directly — route " +
            "through the private emitCallReject(callId:) helper to inherit the " +
            "socket-down deferral."
        )
        XCTAssertTrue(
            body.contains("emitCallReject(callId: pending.callId)"),
            "rejectPendingCall must still emit the reject for the pending callId."
        )
    }
}

// MARK: - Retry-on-failure (« Réessayer », parité web/Android)

/// Source-guards for the transient-failure retry: `canRetryCall` gates on the
/// shared [CallRetryPolicy], `retryCall()` re-dials the captured outgoing
/// context, and a retryable end holds the ended screen longer so the user can
/// tap « Réessayer » before it auto-dismisses.
final class RetryCallSourceGuardTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    private func functionBody(of signature: String, in source: String) -> String? {
        guard let range = source.range(of: signature) else { return nil }
        let nextFunc = [
            source.range(of: "\n    func ", range: range.upperBound..<source.endIndex)?.lowerBound,
            source.range(of: "\n    private func ", range: range.upperBound..<source.endIndex)?.lowerBound,
            source.range(of: "\n    var ", range: range.upperBound..<source.endIndex)?.lowerBound,
            source.range(of: "\n    // MARK:", range: range.upperBound..<source.endIndex)?.lowerBound,
        ].compactMap { $0 }.min() ?? source.endIndex
        return String(source[range.lowerBound..<nextFunc])
    }

    func test_canRetryCall_gatesOnPolicyAndOutgoingContext() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "var canRetryCall: Bool", in: source) else {
            XCTFail("canRetryCall not found"); return
        }
        XCTAssertTrue(body.contains("CallRetryPolicy.isRetryable(reason)"),
            "canRetryCall must gate on the shared CallRetryPolicy (one rule, 3 platforms).")
        XCTAssertTrue(body.contains("lastOutgoingContext != nil"),
            "canRetryCall must require a captured outgoing context — an incoming-call " +
            "failure has nothing to re-dial.")
    }

    func test_retryCall_reDialsTheCapturedContext() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "func retryCall()", in: source) else {
            XCTFail("retryCall() not found"); return
        }
        XCTAssertTrue(body.contains("call.canRetryCall"),
            "retryCall must be inert unless canRetryCall — a normal hangup must never re-dial.")
        XCTAssertTrue(body.contains("startCall("),
            "retryCall must re-enter startCall with the captured dial context.")
    }

    func test_startCall_capturesTheOutgoingContextForRetry() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "func startCall(conversationId:", in: source) else {
            XCTFail("startCall not found"); return
        }
        XCTAssertTrue(body.contains("lastOutgoingContext = OutgoingCallContext("),
            "startCall must snapshot the dial context so a transient failure is retryable.")
    }

    func test_endCallInternal_holdsARetryableFailureLongerBeforeAutoSettle() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "func endCallInternal(reason:", in: source) else {
            XCTFail("endCallInternal not found"); return
        }
        XCTAssertTrue(body.contains("callEndRetryableSettleSeconds"),
            "a retryable failure must use the longer settle window so « Réessayer » " +
            "isn't yanked before the user can tap it.")
    }

    func test_endCallInternal_settleDelayReusesCanRetryCall_notADuplicateExpression() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "func endCallInternal(reason:", in: source) else {
            XCTFail("endCallInternal not found"); return
        }
        // Ancré sur l'ASSIGNATION (pas sur « canRetryCall ? » mono-ligne) :
        // le reformatage multi-ligne du ternaire par f0091d146 a cassé
        // l'ancienne forme alors que le comportement était intact.
        XCTAssertTrue(body.contains("let settleDelay = canRetryCall"),
            "the settleDelay branch must reuse `canRetryCall` — by this point `callState` " +
            "is already `.ended(reason: reason)`, so re-deriving " +
            "`CallRetryPolicy.isRetryable(reason) && lastOutgoingContext != nil` inline is a " +
            "byte-for-byte duplicate of canRetryCall that can silently drift from it.")
        XCTAssertFalse(body.contains("CallRetryPolicy.isRetryable(reason) && lastOutgoingContext != nil"),
            "the inline duplicate of canRetryCall's condition must be gone.")
    }
}

// MARK: - WebRTC Configure Failure Handling (calling-stack audit 2026-08-15)

/// `WebRTCService.configure` used to swallow a genuine peer-connection
/// creation failure and return Void — every one of these 4 call-setup paths
/// proceeded as if configuration had succeeded, wasting audio-session /
/// reliability-monitor setup on a call that could never connect. Source
/// guards (rather than a live async exercise of `startCall`'s fire-and-forget
/// `Task`) match this file's own convention for asserting fire-and-forget
/// setup-flow shape elsewhere in this suite.
final class WebRTCConfigureFailureSourceGuardTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    private func functionBody(of signature: String, in source: String) -> String? {
        guard let range = source.range(of: signature) else { return nil }
        let nextFunc = [
            source.range(of: "\n    func ", range: range.upperBound..<source.endIndex)?.lowerBound,
            source.range(of: "\n    private func ", range: range.upperBound..<source.endIndex)?.lowerBound,
            source.range(of: "\n    @discardableResult", range: range.upperBound..<source.endIndex)?.lowerBound,
            source.range(of: "\n    var ", range: range.upperBound..<source.endIndex)?.lowerBound,
            source.range(of: "\n    // MARK:", range: range.upperBound..<source.endIndex)?.lowerBound,
        ].compactMap { $0 }.min() ?? source.endIndex
        return String(source[range.lowerBound..<nextFunc])
    }

    func test_startCall_abortsOnConfigureFailure() throws {
        let source = try callManagerSource()
        guard let caller = functionBody(of: "func startCall(conversationId:", in: source),
              let body = functionBody(of: "private func runOutgoingCallSetup(", in: source) else {
            XCTFail("startCall or runOutgoingCallSetup not found"); return
        }
        XCTAssertTrue(caller.contains("await self.runOutgoingCallSetup("), "startCall must run its setup through runOutgoingCallSetup")
        XCTAssertTrue(
            body.contains("guard call.webRTCService.configure(isVideo: isVideo, iceServers: dynamicServers) else"),
            "startCall must check webRTCService.configure's result and abort on failure " +
            "instead of proceeding to activate the audio session on a call that can never connect."
        )
        XCTAssertTrue(body.contains("call.failCall("),
            "a configure failure must route through failCall so CallKit/Recents is told the call ended.")
    }

    func test_rejoinActiveCall_abortsOnConfigureFailure() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "func rejoinActiveCall(callId:", in: source) else {
            XCTFail("rejoinActiveCall not found"); return
        }
        XCTAssertTrue(
            body.contains("guard call.webRTCService.configure(isVideo: isVideo, iceServers: nil) else"),
            "rejoinActiveCall must check webRTCService.configure's result and abort on failure."
        )
        XCTAssertTrue(body.contains("return false"),
            "rejoinActiveCall's configure guard must return false, matching its Bool contract.")
    }

    func test_reportIncomingVoIPCall_abortsOnConfigureFailure() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "func reportIncomingVoIPCall(callId:", in: source) else {
            XCTFail("reportIncomingVoIPCall not found"); return
        }
        XCTAssertTrue(
            body.contains("guard call.webRTCService.configure(isVideo: isVideo, iceServers: iceServers) else"),
            "reportIncomingVoIPCall must check webRTCService.configure's result and abort on failure."
        )
    }

    func test_handleIncomingCallNotification_abortsOnConfigureFailure() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "func handleIncomingCallNotification(callId:", in: source) else {
            XCTFail("handleIncomingCallNotification not found"); return
        }
        XCTAssertTrue(
            body.contains("guard call.webRTCService.configure(isVideo: isVideo, iceServers: iceServers) else"),
            "handleIncomingCallNotification must check webRTCService.configure's result and abort on failure."
        )
    }
}

// MARK: - Quality Label Mapping (§gateway connection quality ladder)

/// `CallManager.connectionQualityLabel(for:)` collapses the client's 5-tier ladder
/// into the 4-tier string expected by the gateway's `call:quality-report` schema.
/// Tests are pure static — no singletons, no network.
@MainActor
final class CallManagerConnectionQualityLabelTests: XCTestCase {

    func test_excellent_mapsToExcellent() {
        XCTAssertEqual(CallManager.connectionQualityLabel(for: .excellent), "excellent")
    }

    func test_good_mapsToGood() {
        XCTAssertEqual(CallManager.connectionQualityLabel(for: .good), "good")
    }

    func test_fair_mapsToFair() {
        XCTAssertEqual(CallManager.connectionQualityLabel(for: .fair), "fair")
    }

    func test_poor_mapsToPoor() {
        XCTAssertEqual(CallManager.connectionQualityLabel(for: .poor), "poor")
    }

    func test_critical_collapsesToPoor() {
        // Gateway has no "critical" tier; critical collapses to "poor" so
        // the report schema never rejects the call:quality-report event.
        XCTAssertEqual(CallManager.connectionQualityLabel(for: .critical), "poor")
    }

    func test_poorAndCritical_bothMapToPoor() {
        XCTAssertEqual(
            CallManager.connectionQualityLabel(for: .poor),
            CallManager.connectionQualityLabel(for: .critical),
            "poor and critical must both map to 'poor' — gateway's 4-tier ladder has no critical tier"
        )
    }
}

// MARK: - TURN Refresh TTL Guard (§scheduleTURNCredentialRefresh)

/// Source-level guards verifying `scheduleTURNCredentialRefresh` protects
/// against a malformed or zero TTL from the gateway that would cause an
/// immediate tight-loop of TURN credential requests.
@MainActor
final class CallManagerTURNRefreshGuardTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    private func refreshBody(_ source: String) -> String? {
        guard let start = source.range(of: "func scheduleTURNCredentialRefresh") else { return nil }
        let end = source.range(of: "\n    private func ", range: start.upperBound..<source.endIndex)?.lowerBound
                ?? source.range(of: "\n    func ", range: start.upperBound..<source.endIndex)?.lowerBound
                ?? source.endIndex
        return String(source[start.lowerBound..<end])
    }

    func test_turnRefreshScheduler_existsInSource() throws {
        let source = try callManagerSource()
        XCTAssertNotNil(
            source.range(of: "func scheduleTURNCredentialRefresh"),
            "scheduleTURNCredentialRefresh must exist in CallManager.swift — " +
            "without it, TURN credentials are never proactively refreshed during a call."
        )
    }

    func test_turnRefreshScheduler_hasMinimumTTLGuard() throws {
        let source = try callManagerSource()
        guard let body = refreshBody(source) else {
            XCTFail("scheduleTURNCredentialRefresh body not found"); return
        }
        // The floor-clamp lives in CallReliabilityPolicy.turnRefreshDelay
        // (unit-tested in TurnRefreshDelayPolicyTests): a degenerate TTL clamps
        // to turnMinRefreshDelaySeconds instead of disarming the refresh — the
        // old `guard ttl >= 60 else return` skipped scheduling entirely and let
        // mid-call credentials expire with no refresh armed.
        XCTAssertTrue(
            body.contains("CallReliabilityPolicy.turnRefreshDelay"),
            "scheduleTURNCredentialRefresh must compute its delay via " +
            "CallReliabilityPolicy.turnRefreshDelay — the policy owns the minimum-TTL " +
            "clamp that prevents a tight request loop on a malformed or zero TTL."
        )
    }

    func test_turnRefreshScheduler_cancelsExistingTask_beforeRescheduling() throws {
        let source = try callManagerSource()
        guard let body = refreshBody(source) else {
            XCTFail("scheduleTURNCredentialRefresh body not found"); return
        }
        XCTAssertTrue(
            body.contains("turnRefreshTask?.cancel()"),
            "scheduleTURNCredentialRefresh must cancel the existing task before creating a " +
            "new one — otherwise duplicate refresh requests accumulate over a long call."
        )
    }

    func test_turnRefreshScheduler_uses80PercentOfTTL() throws {
        let source = try callManagerSource()
        guard let body = refreshBody(source) else {
            XCTFail("scheduleTURNCredentialRefresh body not found"); return
        }
        // The 80%-of-TTL computation moved into CallReliabilityPolicy.turnRefreshDelay,
        // where it is behaviour-tested (TurnRefreshDelayPolicyTests
        // .test_turnRefreshDelay_nominalTTL_is80Percent). Here we guard the wiring:
        // the scheduler must delegate to the policy with the gateway TTL.
        XCTAssertTrue(
            body.contains("CallReliabilityPolicy.turnRefreshDelay(ttl: ttl)"),
            "scheduleTURNCredentialRefresh must delegate its delay to " +
            "CallReliabilityPolicy.turnRefreshDelay(ttl:) so credentials are renewed at " +
            "80% of TTL (20% safety window) with the minimum-delay clamp applied."
        )
    }

    func test_turnRefreshScheduler_guardCallIsActiveBeforeEmitting() throws {
        let source = try callManagerSource()
        guard let body = refreshBody(source) else {
            XCTFail("scheduleTURNCredentialRefresh body not found"); return
        }
        XCTAssertTrue(
            body.contains("callState.isActive"),
            "The deferred TURN refresh Task must guard `callState.isActive` before emitting — " +
            "a refresh emitted after call end would waste a TURN credential request."
        )
    }
}

