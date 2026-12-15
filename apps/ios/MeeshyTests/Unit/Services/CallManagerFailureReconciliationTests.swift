import XCTest
import MeeshySDK
@testable import Meeshy

// MARK: - Call-waiting hygiene + CallKit failure teardown (audit 2026-07-02, bugs 1-3)

@MainActor
final class CallWaitingAndFailureTeardownTests: XCTestCase {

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

    // MARK: Bug 3 — remote hangup of the WAITING call must dismiss the banner

    func test_clearPendingIncomingCall_helperExists_andClearsBothFields() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "func clearPendingIncomingCall(ifMatching", in: source) else {
            XCTFail(
                "clearPendingIncomingCall(ifMatching:) missing — when the caller of the WAITING " +
                "call hangs up (call:ended/missed/force-leave for pendingIncomingCall.callId), the " +
                "banner must be dismissed instead of lingering 15s and offering End & Answer on a dead call"
            )
            return
        }
        XCTAssertTrue(body.contains("pendingIncomingCall = nil"), "helper must clear pendingIncomingCall")
        XCTAssertTrue(body.contains("showCallWaitingBanner = false"), "helper must hide the banner")
    }

    func test_terminalSocketListeners_routeEventsThroughPendingCallCheck() throws {
        let source = try callManagerSource()
        // Definition + at least callEnded, callMissed, callForcedLeave and
        // callAlreadyAnswered call sites. Each of those listeners guards on
        // currentCallId (the ACTIVE call) and early-returns for the waiting
        // call's callId — the pending-call check must run before/independently
        // of that guard.
        let occurrences = source.components(separatedBy: "clearPendingIncomingCall(ifMatching").count - 1
        XCTAssertGreaterThanOrEqual(
            occurrences, 5,
            "expected the 4 terminal socket listeners (callEnded, callMissed, callForcedLeave, " +
            "callAlreadyAnswered) to route their event through clearPendingIncomingCall(ifMatching:) " +
            "— found \(occurrences - 1 >= 0 ? occurrences : 0) occurrence(s) total (incl. definition)"
        )
    }

    // MARK: Bug 2 — TURN credentials must survive the call-waiting hand-off

    func test_pendingIncomingCall_carriesIceServers() throws {
        let source = try AppSourceGuard.unit("Meeshy/Features/Call/Services/IncomingCall.swift")
        XCTAssertTrue(
            source.contains("let iceServers: [IceServer]?"),
            "pendingIncomingCall must store the iceServers that arrived with the waiting call — " +
            "otherwise End & Answer configures the PeerConnection STUN-only and CGNAT/symmetric-NAT " +
            "callers get no media after the hand-off"
        )
    }

    func test_busyPaths_storeIceServersInPendingCall() throws {
        let source = try callManagerSource()
        let occurrences = source.components(separatedBy: "iceServers: iceServers, conversationId: conversationId)").count - 1
        XCTAssertGreaterThanOrEqual(
            occurrences, 2,
            "both busy paths (reportIncomingVoIPCall + handleIncomingCallNotification) must persist " +
            "the received iceServers into pendingIncomingCall"
        )
    }

    func test_endCurrentAndAnswerPending_forwardsIceServers() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "func endCurrentAndAnswerPending", in: source) else {
            XCTFail("endCurrentAndAnswerPending not found"); return
        }
        XCTAssertTrue(
            body.contains("iceServers: pending.iceServers"),
            "endCurrentAndAnswerPending must forward the stored iceServers to " +
            "handleIncomingCallNotification — the 2nd call's TURN credentials are otherwise lost"
        )
    }

    // MARK: Bug 1 — failure teardowns must inform CallKit

    func test_failCall_reportsFailureToCallKitBeforeTeardown() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "func failCall(", in: source) else {
            XCTFail(
                "failCall(_:) missing — failure teardowns (initiate-ACK failure, local-media failure, " +
                "setRemoteDescription failure, connecting watchdog, call:error, createOffer failure) " +
                "must report the end to CallKit or the system call UI stays stranded"
            )
            return
        }
        guard let reportRange = body.range(of: "reportCall(with:"),
              let teardownRange = body.range(of: "endCallInternal(reason: .failed(") else {
            XCTFail("failCall must reportCall(ended) to CallKit then run endCallInternal(.failed)"); return
        }
        XCTAssertLessThan(
            reportRange.lowerBound, teardownRange.lowerBound,
            "failCall must report to CallKit BEFORE endCallInternal nils activeCallUUID"
        )
    }

    func test_noDirectFailedTeardown_outsideFailCallAndCallKitErrorCallbacks() throws {
        let source = try callManagerSource()
        let offenders = source
            .components(separatedBy: "\n")
            .filter { $0.contains("endCallInternal(reason: .failed") }
            .filter { !$0.contains("CallKit error") && !$0.contains(".failed(reasonMessage)") }
        XCTAssertTrue(
            offenders.isEmpty,
            "every failure teardown must go through failCall(_:) so CallKit is informed. " +
            "Direct endCallInternal(.failed) is only allowed inside failCall itself and in the " +
            "reportNewIncomingCall/CXStartCallAction error callbacks (\"CallKit error\" — CallKit " +
            "never accepted the call). Offending lines: \(offenders)"
        )
    }
}

// MARK: - Degraded-signaling indicator wiring (EXIGENCE №1)

@MainActor
final class SignalingDegradedIndicatorTests: XCTestCase {

    private func sourceFile(_ relativePath: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent(relativePath)
        return try String(contentsOf: url, encoding: .utf8)
    }

    func test_callManager_declaresIsSignalingDegraded() throws {
        let source = try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
        XCTAssertTrue(
            source.contains("@Published var isSignalingDegraded"),
            "CallManager must expose the degraded-signaling flag for CallView — a socket drop " +
            "during an established call is invisible otherwise (media is P2P and keeps flowing)"
        )
    }

    func test_callManager_observesConnectionState_readOnly() throws {
        let source = try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
        XCTAssertTrue(
            source.contains("socket.$connectionState"),
            "setupSocketListeners must observe the socket connectionState publisher to drive the indicator"
        )
        XCTAssertTrue(
            source.contains("CallReliabilityPolicy.signalingDegraded("),
            "the indicator must be computed by the pure policy (testable, no lifecycle side effects)"
        )
    }

    func test_endCallInternal_resetsIsSignalingDegraded() throws {
        let source = try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
        XCTAssertTrue(
            source.contains("isSignalingDegraded = false"),
            "endCallInternal must reset the indicator so it never leaks into the next call"
        )
    }

    func test_callView_surfacesSignalingDegradedState_viaDiscreetStatusPill() throws {
        let source = try AppSourceGuard.callViewSource()
        XCTAssertTrue(
            source.contains("callManager.isSignalingDegraded"),
            "CallView must still react to the signaling-degraded state"
        )
        XCTAssertTrue(
            source.contains("call.status.signaling"),
            "the state must be surfaced by the discreet inline status pill « Serveur déconnecté »"
        )
        XCTAssertFalse(
            source.contains("signalingDegradedBanner"),
            "the intrusive pop-up banner was removed (user feedback 2026-07-13) — no more transient pop-up for network weakness"
        )
    }
}

// MARK: - call:error disposition wiring (chaos-test prod 2026-07-02)

@MainActor
final class CallErrorNonFatalWhitelistTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    func test_callErrorSink_appliesThePureDisposition_beforeAnyTeardown() throws {
        let source = try callManagerSource()
        guard let resolveRange = source.range(of: "CallErrorDisposition.resolve("),
              let teardownRange = source.range(of: "call.failCall(message)") else {
            XCTFail("expected the disposition call and the call:error teardown to coexist"); return
        }
        XCTAssertLessThan(
            resolveRange.lowerBound, teardownRange.lowerBound,
            "the call:error disposition must be decided BEFORE the teardown — relay codes " +
            "(TARGET_NOT_FOUND, RATE_LIMIT_EXCEEDED, INVALID_SIGNAL) and errors naming another call never end a healthy call"
        )
    }

    func test_callErrorSink_endsTheCallOnlyThroughTheSurfaceDisposition() throws {
        let source = try callManagerSource()
        guard let surfaceRange = source.range(of: "case .surface(let endsCall):"),
              let teardownRange = source.range(of: "call.failCall(message)") else {
            XCTFail("expected the surface disposition and the call:error teardown to coexist"); return
        }
        XCTAssertLessThan(surfaceRange.lowerBound, teardownRange.lowerBound)
        XCTAssertTrue(
            source.contains("if endsCall { call.failCall(message) }"),
            "failCall must only run when the disposition says the error ends the call"
        )
    }

    func test_callErrorSink_reconcilesCallEndedThroughTheCanonicalRemoteEndPath() throws {
        let source = try callManagerSource()
        guard let reconcileRange = source.range(of: "case .reconcileEnd(let callId):") else {
            XCTFail("reconcileEnd disposition not handled"); return
        }
        let tail = String(source[reconcileRange.upperBound...].prefix(400))
        XCTAssertTrue(
            tail.contains("call.handleRemoteEnd(callId: callId)"),
            "CALL_ENDED is a terminal-state reconciliation, not a failure — it must route through handleRemoteEnd"
        )
    }
}

// MARK: - Local teardown must materialise server-side (chaos-test prod 2026-07-02)

@MainActor
final class LocalTeardownServerReconciliationTests: XCTestCase {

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

    // Proof from prod gateway logs (window 13:56-13:59Z): the callee tore down
    // locally on an error and NO call:end/leave ever reached the gateway — the
    // caller stayed in a zombie call for ~48s until its own watchdogs fired.

    func test_emitCallEndReliably_defersWhenSocketDown_andReconcilesOnReconnect() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "func emitCallEndReliably(", in: source) else {
            XCTFail(
                "emitCallEndReliably(callId:) missing — every local teardown must materialise " +
                "server-side (ACK + fallback), and a hang-up during a signaling outage must be " +
                "remembered and re-emitted on the next socket connect (mission: reconciliation)"
            )
            return
        }
        XCTAssertTrue(
            body.contains("armPendingEndReconciliation(callId: callId, reason: nil)"),
            "when the socket is down, the callId must be remembered for reconciliation"
        )
        XCTAssertTrue(
            body.contains("emitCallEndWithAck"),
            "when the socket is up, the ACK-first path must be used"
        )
        XCTAssertTrue(
            source.contains("let pending = call.pendingEndReconciliations"),
            "the socket connectionState observer must replay the deferred call:end on reconnect"
        )
    }

    /// Longue durée : le compteur de réarmements par appel ne se vidait jamais — une entrée par appel à fin
    /// incertaine, pour toute la vie du processus. Il est borné, et le plafond par appel tient toujours.
    func test_endReconciliationArmings_isBoundedAcrossManyCalls() {
        let manager = CallManager.shared
        let savedPending = manager.pendingEndReconciliations
        let savedArmings = manager.endReconciliationArmings
        defer {
            manager.pendingEndReconciliations = savedPending
            manager.endReconciliationArmings = savedArmings
        }
        manager.endReconciliationArmings.removeAll()
        let total = CallManager.endReconciliationArmingCapacity + 6
        for index in 0..<total {
            manager.armPendingEndReconciliation(callId: "bounded-call-\(index)", reason: nil)
        }
        XCTAssertEqual(manager.endReconciliationArmings.count, CallManager.endReconciliationArmingCapacity)
        XCTAssertNil(manager.endReconciliationArmings["bounded-call-0"], "le plus ancien appel est évincé")

        for _ in 0..<(CallManager.maxEndReconciliationArmings + 2) {
            manager.armPendingEndReconciliation(callId: "capped-call", reason: nil)
        }
        XCTAssertEqual(manager.endReconciliationArmings["capped-call"], CallManager.maxEndReconciliationArmings)
    }

    /// #9111 — failCall informe toujours la passerelle, mais par la politique de
    /// reprise : `call:end` pour un appel jamais décroché, `call:leave` ou rien
    /// pour un appel décroché (`CallResumePolicyTests`).
    func test_failCall_informsTheServerThroughTheResumePolicy_beforeLocalTeardown() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "func failCall(", in: source) else {
            XCTFail("failCall not found"); return
        }
        guard let emitRange = body.range(of: "abandonOnServer(cause: .failure)"),
              let teardownRange = body.range(of: "endCallInternal(reason: .failed(") else {
            XCTFail("expected both the server signal and the local teardown in failCall"); return
        }
        XCTAssertLessThan(
            emitRange.lowerBound, teardownRange.lowerBound,
            "the signal must capture currentCallId BEFORE endCallInternal nils it"
        )
        XCTAssertFalse(body.contains("emitCallEndReliably("), "failCall never ends a call for everyone on its own")
    }

    func test_endCall_usesSharedReliableEmit() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "func endCall()", in: source) else {
            XCTFail("endCall not found"); return
        }
        XCTAssertTrue(
            body.contains("emitCallEndReliably("),
            "endCall must route through the shared reliable emit so a hang-up during a " +
            "signaling outage is reconciled on reconnect instead of silently lost"
        )
    }
}

// MARK: - ACK-failure must also reconcile (chaos-test 2, callId 6a4690a2…)

@MainActor
final class AckFailureReconciliationTests: XCTestCase {

    func test_emitCallEndReliably_remembersCallId_whenAckFails() throws {
        // Chaos-test 2: the caller's ring-timeout call:end had its ACK fail
        // during the post-restart churn — the socket LOOKED connected so the
        // deferred-reconciliation path never armed, the fire-and-forget
        // fallback was lost, and the CallSession decayed to failed/91s via the
        // GC instead of resolving missed. An unacked end must be remembered
        // and replayed on the next connect exactly like a socket-down end
        // (the gateway end handler is idempotent).
        let source = try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
        guard let fnRange = source.range(of: "func emitCallEndReliably(") else {
            XCTFail("emitCallEndReliably not found"); return
        }
        let body = String(source[fnRange.lowerBound...].prefix(1600))
        let occurrences = body.components(separatedBy: "armPendingEndReconciliation(callId: callId, reason: nil)").count - 1
        XCTAssertGreaterThanOrEqual(
            occurrences, 2,
            "emitCallEndReliably must arm the reconciliation in BOTH branches: socket known down " +
            "AND ACK failure (socket believed up but the emit never materialised server-side)"
        )
    }
}

// MARK: - call_cancel background push → end ringing policy (phantom-ring hardening)

/// Pure decision for the `call_cancel` silent push: it may ONLY kill a
/// still-ringing INCOMING call whose callId matches the push. A late or
/// replayed cancel must never touch a connected call, an outgoing ring, or
/// an unrelated call.
@MainActor
final class CallCancellationPolicyTests: XCTestCase {

    func test_matchingIncomingRing_ends() {
        XCTAssertTrue(CallReliabilityPolicy.shouldEndRingingOnCancellation(
            pushCallId: "c1", currentCallId: "c1", callState: .ringing(isOutgoing: false)
        ))
    }

    func test_callIdMismatch_ignored() {
        XCTAssertFalse(CallReliabilityPolicy.shouldEndRingingOnCancellation(
            pushCallId: "c1", currentCallId: "c2", callState: .ringing(isOutgoing: false)
        ))
    }

    func test_noCurrentCall_ignored() {
        XCTAssertFalse(CallReliabilityPolicy.shouldEndRingingOnCancellation(
            pushCallId: "c1", currentCallId: nil, callState: .idle
        ))
    }

    func test_connectedCall_neverEndedByLateCancel() {
        XCTAssertFalse(CallReliabilityPolicy.shouldEndRingingOnCancellation(
            pushCallId: "c1", currentCallId: "c1", callState: .connected
        ))
    }

    func test_outgoingRing_ignored() {
        XCTAssertFalse(CallReliabilityPolicy.shouldEndRingingOnCancellation(
            pushCallId: "c1", currentCallId: "c1", callState: .ringing(isOutgoing: true)
        ))
    }

    /// Source-guards: the wiring exists end-to-end — AppDelegate routes the
    /// silent push, CallManager gates on the policy and reports CallKit end.
    func test_wiring_appDelegateRoutesCancel_andManagerReportsCallKitEnd() throws {
        let base = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
        let appDelegate = try String(
            contentsOf: base.appendingPathComponent("Meeshy/AppDelegate.swift"), encoding: .utf8)
        XCTAssertTrue(
            appDelegate.contains("call_cancel") && appDelegate.contains("endRingingFromCancellation"),
            "AppDelegate.didReceiveRemoteNotification must route type=call_cancel to CallManager.endRingingFromCancellation"
        )
        let manager = try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
        guard let fnRange = manager.range(of: "func endRingingFromCancellation(") else {
            XCTFail("CallManager.endRingingFromCancellation not found"); return
        }
        let body = String(manager[fnRange.lowerBound...].prefix(2000))
        XCTAssertTrue(
            body.contains("shouldEndRingingOnCancellation"),
            "endRingingFromCancellation must gate on CallReliabilityPolicy.shouldEndRingingOnCancellation"
        )
        XCTAssertTrue(
            body.contains(".remoteEnded"),
            "endRingingFromCancellation must report the CallKit end with reason .remoteEnded"
        )
    }

    // Audit gateway-calls (2026-08-15): every SOCKET-based terminal listener
    // (call:ended/missed/already-answered/forced-leave) clears the waiting
    // banner FIRST via clearPendingIncomingCall(ifMatching:) — this push is
    // the socketless counterpart of the same event family and must do the
    // same, or a cancel for the WAITING call (not the primary ring) leaves
    // the banner offering "Answer/Reject" for an already-cancelled call.
    func test_endRingingFromCancellation_clearsPendingIncomingCallBanner() throws {
        let manager = try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
        guard let fnRange = manager.range(of: "func endRingingFromCancellation(") else {
            XCTFail("CallManager.endRingingFromCancellation not found"); return
        }
        let body = String(manager[fnRange.lowerBound...].prefix(2000))
        XCTAssertTrue(
            body.contains("clearPendingIncomingCall(ifMatching: callId)"),
            "endRingingFromCancellation must clear a matching pending (waiting-banner) call — " +
            "shouldEndRingingOnCancellation only ever matches the PRIMARY ring, so a cancel for a " +
            "call sitting in the waiting banner would otherwise never dismiss it."
        )
        guard let clearRange = body.range(of: "clearPendingIncomingCall(ifMatching: callId)"),
              let guardRange = body.range(of: "guard CallReliabilityPolicy.shouldEndRingingOnCancellation") else {
            XCTFail("expected both the banner clear and the policy guard in endRingingFromCancellation"); return
        }
        XCTAssertLessThan(
            clearRange.lowerBound, guardRange.lowerBound,
            "the banner clear must run BEFORE the policy guard — mirrors every socket-based " +
            "terminal listener, which clears unconditionally rather than gating it on the guard."
        )
    }
}

// MARK: - call_answered_elsewhere silent push (multi-device socketless)

/// Miroir du call_cancel pour le multi-device : quand un autre device du même
/// compte décroche, le device secondaire SOCKETLESS (réveillé par push VoIP,
/// WebSocket jamais monté) ne reçoit pas `call:already-answered` — la push
/// background `call_answered_elsewhere` doit couper sa sonnerie avec la raison
/// CallKit `.answeredElsewhere` (Recents : « répondu sur un autre appareil »).
@MainActor
final class CallAnsweredElsewherePushTests: XCTestCase {

    func test_wiring_appDelegateRoutesAnsweredElsewhere_andManagerReportsAnsweredElsewhere() throws {
        let base = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
        let appDelegate = try String(
            contentsOf: base.appendingPathComponent("Meeshy/AppDelegate.swift"), encoding: .utf8)
        XCTAssertTrue(
            appDelegate.contains("call_answered_elsewhere") && appDelegate.contains("endRingingAnsweredElsewhere"),
            "AppDelegate.didReceiveRemoteNotification must route type=call_answered_elsewhere to CallManager.endRingingAnsweredElsewhere"
        )
        let manager = try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
        guard let fnRange = manager.range(of: "func endRingingAnsweredElsewhere(") else {
            XCTFail("CallManager.endRingingAnsweredElsewhere not found"); return
        }
        let body = String(manager[fnRange.lowerBound...].prefix(2000))
        XCTAssertTrue(
            body.contains("shouldEndRingingOnCancellation"),
            "endRingingAnsweredElsewhere must gate on the same pure policy as call_cancel (exact callId + incoming ring only)"
        )
        XCTAssertTrue(
            body.contains(".answeredElsewhere"),
            "endRingingAnsweredElsewhere must report the CallKit end with reason .answeredElsewhere (Recents parity with the socket path)"
        )
    }

    // Audit gateway-calls (2026-08-15): same rationale as
    // endRingingFromCancellation's equivalent test — the socket path
    // (call:already-answered) clears the waiting banner first.
    func test_endRingingAnsweredElsewhere_clearsPendingIncomingCallBanner() throws {
        let manager = try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
        guard let fnRange = manager.range(of: "func endRingingAnsweredElsewhere(") else {
            XCTFail("CallManager.endRingingAnsweredElsewhere not found"); return
        }
        let body = String(manager[fnRange.lowerBound...].prefix(2000))
        XCTAssertTrue(
            body.contains("clearPendingIncomingCall(ifMatching: callId)"),
            "endRingingAnsweredElsewhere must clear a matching pending (waiting-banner) call — " +
            "shouldEndRingingOnCancellation only ever matches the PRIMARY ring, so an " +
            "answered-elsewhere push for a call sitting in the waiting banner would otherwise " +
            "never dismiss it."
        )
        guard let clearRange = body.range(of: "clearPendingIncomingCall(ifMatching: callId)"),
              let guardRange = body.range(of: "guard CallReliabilityPolicy.shouldEndRingingOnCancellation") else {
            XCTFail("expected both the banner clear and the policy guard in endRingingAnsweredElsewhere"); return
        }
        XCTAssertLessThan(
            clearRange.lowerBound, guardRange.lowerBound,
            "the banner clear must run BEFORE the policy guard — mirrors every socket-based " +
            "terminal listener, which clears unconditionally rather than gating it on the guard."
        )
    }
}

// MARK: - Call setup metrics (ring vs negotiation split)

/// `setupTimeMs` (initiated→connected) inclut le temps de sonnerie HUMAIN —
/// 23 s observés en prod, inutilisable pour détecter une régression du setup
/// WebRTC. `negotiationTimeMs` (answer/join→connected) isole la partie
/// technique. Fonction pure : -1 dès qu'un ancrage manque, jamais de 0 menteur.
@MainActor
final class CallSetupMetricsTests: XCTestCase {

    private let t0: TimeInterval = 1_000_000

    func test_bothAnchors_present_splitsRingFromNegotiation() {
        let metrics = CallReliabilityPolicy.callSetupMetrics(
            initiatedAt: t0,
            negotiationStartAt: t0 + 20,   // 20 s de sonnerie
            connectedAt: t0 + 21.5          // 1.5 s de négo
        )
        XCTAssertEqual(metrics.setupTimeMs, 21_500)
        XCTAssertEqual(metrics.negotiationTimeMs, 1_500)
    }

    func test_neverConnected_bothMinusOne() {
        let metrics = CallReliabilityPolicy.callSetupMetrics(
            initiatedAt: t0, negotiationStartAt: t0 + 5, connectedAt: nil
        )
        XCTAssertEqual(metrics.setupTimeMs, -1)
        XCTAssertEqual(metrics.negotiationTimeMs, -1)
    }

    func test_missingNegotiationAnchor_negotiationMinusOne_setupStillComputed() {
        let metrics = CallReliabilityPolicy.callSetupMetrics(
            initiatedAt: t0, negotiationStartAt: nil, connectedAt: t0 + 3
        )
        XCTAssertEqual(metrics.setupTimeMs, 3_000)
        XCTAssertEqual(metrics.negotiationTimeMs, -1)
    }

    func test_missingInitiatedAnchor_setupMinusOne_negotiationStillComputed() {
        let metrics = CallReliabilityPolicy.callSetupMetrics(
            initiatedAt: nil, negotiationStartAt: t0, connectedAt: t0 + 2
        )
        XCTAssertEqual(metrics.setupTimeMs, -1)
        XCTAssertEqual(metrics.negotiationTimeMs, 2_000)
    }

    /// Câblage : le payload analytics porte negotiationTimeMs et les DEUX
    /// ancrages existent (answerCall côté appelé, participant-joined côté
    /// appelant), avec reset per-call.
    func test_wiring_payloadCarriesNegotiationTime_andAnchorsAreSet() throws {
        let source = try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
        XCTAssertTrue(
            source.contains("\"negotiationTimeMs\""),
            "call:analytics payload must carry negotiationTimeMs"
        )
        XCTAssertTrue(
            source.contains("callSetupMetrics"),
            "emitCallAnalyticsIfNeeded must compute metrics via the pure CallReliabilityPolicy.callSetupMetrics"
        )
        let anchorCount = source.components(separatedBy: "analytics.negotiationStartUptime = ").count - 1
        XCTAssertGreaterThanOrEqual(
            anchorCount, 2,
            "The negotiation anchor must be stamped on BOTH sides: answerCall (callee) and participant-joined (caller)"
        )
        XCTAssertTrue(
            source.contains("analytics.resetAccumulators()"),
            "The negotiation anchor must be reset per call"
        )
    }
}

// MARK: - Analytics quality distribution (pure) + periodic snapshots

/// L'appel réel du 2026-07-03 (29 min 40) a perdu la row analytics du côté
/// dont l'app a été TUÉE en background avant l'émission de teardown. Les
/// snapshots périodiques « in_progress » (60 s, écrasés côté gateway par
/// updateMany) garantissent qu'un kill ne perd au pire que la dernière
/// minute. La distribution est calculée PUREMENT (fenêtre de niveau ouverte
/// incluse virtuellement, aucune mutation des accumulateurs).
@MainActor
final class CallAnalyticsSnapshotTests: XCTestCase {

    private let t0: TimeInterval = 2_000_000

    func test_distribution_includesOpenWindow_withoutMutation() {
        let accumulated: [VideoQualityLevel: Double] = [.excellent: 60]
        let dist = CallReliabilityPolicy.qualityDistribution(
            accumulatedSeconds: accumulated,
            openWindowLevel: .poor,
            openWindowSince: t0,
            now: t0 + 40
        )
        XCTAssertEqual(dist["excellent"] ?? 0, 0.6, accuracy: 0.001)
        XCTAssertEqual(dist["poor"] ?? 0, 0.4, accuracy: 0.001)
        XCTAssertEqual(accumulated[.excellent], 60, "the input accumulator must never be mutated")
    }

    func test_distribution_mergesCriticalIntoPoor() {
        let dist = CallReliabilityPolicy.qualityDistribution(
            accumulatedSeconds: [.poor: 10, .critical: 10, .good: 80],
            openWindowLevel: nil, openWindowSince: nil, now: t0
        )
        XCTAssertEqual(dist["poor"] ?? 0, 0.2, accuracy: 0.001)
        XCTAssertEqual(dist["good"] ?? 0, 0.8, accuracy: 0.001)
    }

    func test_distribution_emptyCall_defaultsToExcellent() {
        let dist = CallReliabilityPolicy.qualityDistribution(
            accumulatedSeconds: [:], openWindowLevel: nil, openWindowSince: nil, now: t0
        )
        XCTAssertEqual(dist["excellent"], 1.0)
    }

    func test_distribution_clockSkew_neverNegative() {
        let dist = CallReliabilityPolicy.qualityDistribution(
            accumulatedSeconds: [.excellent: 10],
            openWindowLevel: .poor,
            openWindowSince: t0 + 100,   // "since" dans le futur
            now: t0
        )
        XCTAssertEqual(dist["excellent"] ?? 0, 1.0, accuracy: 0.001)
    }

    /// Câblage : snapshots périodiques armés à connected, annulés au teardown,
    /// label « in_progress » ; l'émission finale ne mute plus les accumulateurs.
    func test_wiring_periodicSnapshots_andPureFinalEmit() throws {
        let source = try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")

        XCTAssertTrue(
            source.contains("analyticsSnapshotTask") && source.contains("\"in_progress\""),
            "CallManager must run periodic in_progress analytics snapshots so an app kill loses at most the last window"
        )
        XCTAssertTrue(
            source.contains("analyticsSnapshotTask?.cancel()"),
            "The periodic snapshot task must be cancelled at call teardown"
        )
        guard let fnRange = source.range(of: "private func emitCallAnalyticsIfNeeded(") else {
            XCTFail("emitCallAnalyticsIfNeeded not found"); return
        }
        let body = String(source[fnRange.lowerBound...].prefix(900))
        XCTAssertFalse(
            body.contains("qualitySeconds[previousLevel, default: 0] +="),
            "The final emit must not mutate the quality accumulators — the open window is folded in PURELY by CallReliabilityPolicy.qualityDistribution"
        )
        let recorder = try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager+AnalyticsRecorder.swift")
        XCTAssertTrue(
            recorder.contains("    func payload(uptime: TimeInterval, context: CallAnalyticsContext)"),
            "The analytics payload is built by a NON-mutating CallAnalyticsRecorder.payload — the compiler then forbids folding the open window into the accumulators"
        )
        XCTAssertFalse(recorder.contains("mutating func payload("), "payload must stay non-mutating")
    }
}

// MARK: - System PiP placeholder on remote camera toggle (source guard)

@MainActor
final class CallManagerPiPRemoteMuteSourceGuardTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    /// The system PiP window renders the raw remote track directly onto an
    /// `AVSampleBufferDisplayLayer`, bypassing the SwiftUI placeholder branch
    /// that `videoStream(local:)` already uses for the in-app floating pill.
    /// Without this call, a peer turning their camera off mid-PiP leaves the
    /// floating window showing their last live frame frozen indefinitely.
    func test_callMediaToggled_video_forwardsMuteStateToSystemPiP() throws {
        let source = try callManagerSource()
        guard let toggledRange = source.range(of: "socket.callMediaToggled") else {
            XCTFail("callMediaToggled subscription not found"); return
        }
        guard let videoCaseRange = source.range(of: "case \"video\", \"screen\":", range: toggledRange.lowerBound..<source.endIndex) else {
            XCTFail("\"video\" case not found in callMediaToggled handler"); return
        }
        // Borné sur la fin réelle du `case "video":` plutôt que sur un nombre de
        // caractères : une fenêtre fixe se casse dès qu'un commentaire ou une
        // ligne s'ajoute dans le case, et échoue alors sur un code correct.
        let rest = source[videoCaseRange.lowerBound...]
        let caseEnd = rest.range(of: "case \"audio\":")?.lowerBound ?? rest.endIndex
        let body = String(rest[..<caseEnd])
        // #8063 — la visibilité du flux distant est désormais « caméra OU
        // écran partagé » (`CallScreenShareController.isRemoteVideoVisible`) :
        // le PiP suit la valeur RÉSOLUE, jamais l'événement brut.
        XCTAssertTrue(
            body.contains("let videoEnabled = event.mediaType == \"screen\"")
                && body.contains("call.remoteMedia = call.remoteMedia.applying(.video("),
            "The video case must still update remoteMedia.isVideoEnabled (drives the in-app pill's SwiftUI placeholder)"
        )
        XCTAssertTrue(
            body.contains("call.pip.setRemoteVideoMuted(!call.isRemoteVideoEnabled)"),
            "The video case must forward the inverse of event.enabled to the system PiP controller so it swaps " +
            "to a generic placeholder instead of freezing on the peer's last frame"
        )
    }
}

