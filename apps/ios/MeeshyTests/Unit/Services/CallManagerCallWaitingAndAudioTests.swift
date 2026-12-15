import XCTest
import MeeshySDK
@testable import Meeshy

// MARK: - endCurrentAndAnswerPending race condition guard

@MainActor
final class EndCurrentAndAnswerPendingTests: XCTestCase {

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

    func test_endCurrentAndAnswerPending_hasSettleDelay() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "func endCurrentAndAnswerPending", in: source) else {
            XCTFail("endCurrentAndAnswerPending not found"); return
        }
        XCTAssertTrue(
            body.contains("cancellableSleep(") || body.contains("Task.sleep"),
            "endCurrentAndAnswerPending must sleep before routing the pending call to allow the previous call's " +
            "socket/WebRTC teardown to complete (avoids endCallInternal racing with handleIncomingCallNotification)"
        )
    }

    /// Superseded 2026-07-07 (Finding 1 fix): `pendingIncomingCall` is now
    /// cleared SYNCHRONOUSLY at the top of `endCurrentAndAnswerPending`,
    /// before `endCall()` runs — not inside the settle Task. This is a
    /// *stronger* re-entrancy guard than the original (which cleared it only
    /// after the Task completed 0.5s later): a second `endCurrentAndAnswerPending()`
    /// call during that window now sees `pendingIncomingCall == nil` immediately
    /// and no-ops via its own leading guard, instead of racing to re-read a
    /// value that was still populated. Revalidation-before-answering is now
    /// the dedicated `answeringPendingCallId` token's job (see
    /// `test_endCurrentAndAnswerPending_revalidatesPendingBeforeAnswering`).
    /// « Raccrocher et répondre » remettait l'appel en attente à SONNER
    /// (`handleIncomingCallNotification` le place en `.ringing`) sans y répondre :
    /// l'utilisateur devait appuyer une seconde fois sur Accepter.
    func test_endCurrentAndAnswerPending_answersTheHandedOffCall() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "func endCurrentAndAnswerPending", in: source),
              let handoff = body.range(of: "handleIncomingCallNotification(") else {
            XCTFail("endCurrentAndAnswerPending handoff not found"); return
        }
        let after = String(body[handoff.upperBound...])
        XCTAssertTrue(after.contains("answerCall()"),
                      "après la passation, l'appel en attente doit être répondu, pas re-sonné")
        XCTAssertTrue(after.contains("currentCallId == pending.callId"),
                      "ne répondre qu'à l'appel sur lequel l'utilisateur a agi")
    }

    func test_endCurrentAndAnswerPending_clearsPendingSynchronouslyBeforeEndCall() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "func endCurrentAndAnswerPending", in: source) else {
            XCTFail("endCurrentAndAnswerPending not found"); return
        }
        guard let clearRange = body.range(of: "pendingIncomingCall = nil"),
              let endCallRange = body.range(of: "endCall()") else {
            XCTFail("Expected pendingIncomingCall to be cleared before endCall()"); return
        }
        XCTAssertLessThan(
            clearRange.lowerBound,
            endCallRange.lowerBound,
            "pendingIncomingCall must be cleared BEFORE endCall() runs, so a re-entrant " +
            "endCurrentAndAnswerPending() call during the settle sleep no-ops immediately " +
            "via its own leading guard rather than racing on a still-populated value."
        )
    }

    func test_endCurrentAndAnswerPending_guardsPendingBeforeEndCall() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "func endCurrentAndAnswerPending", in: source) else {
            XCTFail("endCurrentAndAnswerPending not found"); return
        }
        guard let guardRange = body.range(of: "let pending = call.pendingIncomingCall"),
              let endCallRange = body.range(of: "endCall()") else {
            XCTFail("Expected guard + endCall in endCurrentAndAnswerPending"); return
        }
        XCTAssertLessThan(
            guardRange.lowerBound,
            endCallRange.lowerBound,
            "endCurrentAndAnswerPending must guard that a pending call exists before ending the current call"
        )
    }

    /// Audit 2026-07-02 (bug 3 follow-up), corrected 2026-07-07 (Finding 1):
    /// the waiting call can be ended, answered elsewhere, or replaced by a
    /// newer incoming call during the 0.5s settle sleep. The Task must
    /// re-validate before routing it to `handleIncomingCallNotification` —
    /// otherwise it answers a torn-down or wrong call, presenting a phantom
    /// ringing/connecting UI.
    ///
    /// The original guard read `self.pendingIncomingCall?.callId`, but
    /// `endCall()` (invoked earlier in this same function) synchronously
    /// drives `endCallInternal`, which unconditionally nils
    /// `pendingIncomingCall` for an unrelated reason (dropping a stale busy
    /// banner when the ACTIVE call ends). That made the guard compare `nil
    /// == pending.callId`, which is always false — "End & Answer" never
    /// answered the waiting call, on every single invocation. The guard must
    /// use a dedicated token (`answeringPendingCallId`) that survives
    /// `endCall()`'s side effect.
    func test_endCurrentAndAnswerPending_revalidatesPendingBeforeAnswering() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "func endCurrentAndAnswerPending", in: source) else {
            XCTFail("endCurrentAndAnswerPending not found"); return
        }
        guard let taskRange = body.range(of: "Task {"),
              let handleRange = body.range(of: "handleIncomingCallNotification(") else {
            XCTFail("Expected Task { ... handleIncomingCallNotification(...) in endCurrentAndAnswerPending"); return
        }
        let beforeHandle = String(body[taskRange.upperBound..<handleRange.lowerBound])
        XCTAssertTrue(
            beforeHandle.contains("call.answeringPendingCallId == pending.callId"),
            "endCurrentAndAnswerPending's Task must guard `self.answeringPendingCallId == " +
            "pending.callId` (NOT `self.pendingIncomingCall?.callId`, which endCall() already " +
            "nils as a side effect) before calling handleIncomingCallNotification."
        )
        XCTAssertFalse(
            beforeHandle.contains("pendingIncomingCall?.callId == pending.callId"),
            "endCurrentAndAnswerPending's revalidation guard must NOT read pendingIncomingCall — " +
            "endCall() nils it synchronously before the Task runs, making that guard always false."
        )
    }

    /// The revalidation token must be set BEFORE endCall() runs (endCall's
    /// synchronous CallKit/socket teardown must not race a not-yet-armed
    /// guard), and endCall() itself must not clear it — only the settle
    /// Task (on success) or clearPendingIncomingCall (on remote cancellation)
    /// may consume it.
    func test_endCurrentAndAnswerPending_armsTokenBeforeEndCall() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "func endCurrentAndAnswerPending", in: source) else {
            XCTFail("endCurrentAndAnswerPending not found"); return
        }
        guard let armRange = body.range(of: "answeringPendingCallId = pending.callId"),
              let endCallRange = body.range(of: "endCall()") else {
            XCTFail("Expected answeringPendingCallId to be armed before endCall()"); return
        }
        XCTAssertLessThan(
            armRange.lowerBound,
            endCallRange.lowerBound,
            "answeringPendingCallId must be armed with pending.callId BEFORE endCall() runs."
        )
    }

    func test_clearPendingIncomingCall_alsoClearsAnsweringToken() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "func clearPendingIncomingCall", in: source) else {
            XCTFail("clearPendingIncomingCall not found"); return
        }
        XCTAssertTrue(
            body.contains("answeringPendingCallId = nil"),
            "clearPendingIncomingCall (the remote-cancellation path) must also clear " +
            "answeringPendingCallId, or a stale token could let a torn-down call be answered."
        )
    }
}

// MARK: - Call waiting: superseding a still-pending call

/// Audit 2026-07-07 (Finding 2): `pendingIncomingCall` holds a single waiting
/// call, not a queue. Both busy-path incoming-call sites used to overwrite it
/// unconditionally — if a third caller arrived while a second was already
/// waiting, the second caller's call was silently dropped locally (no signal
/// sent, left ringing until the gateway's own ~60s timeout). Both sites must
/// now reject the call being displaced via the same socket signal
/// `rejectPendingCall()` already uses, before overwriting `pendingIncomingCall`.
///
/// Audit 2026-08-10 (Vague 87 fix): the original fix above landed
/// `rejectSupersededPendingCall` calling the raw
/// `MessageSocketManager.shared.emitCallEnd(callId:)` instead of the
/// `emitCallReject(callId:)` helper `rejectPendingCall()` itself uses five
/// lines above it — despite this file's own doc comment claiming to mirror
/// it. `emitCallReject` sends `reason: "rejected"` (the raw `emitCallEnd`
/// sends none, which the gateway resolves to `missed`) and defers+replays
/// when the socket is down (the raw call is silently dropped by the SDK
/// instead). `test_rejectSupersededPendingCall_helperExists_andSignalsCallEnd`
/// below locked in the buggy call — updated to assert the correct one.
@MainActor
final class CallWaitingSupersedeTests: XCTestCase {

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

    func test_rejectSupersededPendingCall_helperExists_andSignalsCallEnd() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "func rejectSupersededPendingCall", in: source) else {
            XCTFail("rejectSupersededPendingCall not found"); return
        }
        XCTAssertTrue(
            body.contains("emitCallReject(callId: superseded.callId)"),
            "rejectSupersededPendingCall must go through emitCallReject(callId:) — same helper " +
            "rejectPendingCall() uses — so the displaced caller's call:end carries reason=\"rejected\" " +
            "(a bare emitCallEnd() resolves to CallStatus.missed on the gateway) and survives a " +
            "socket-down window via the deferred-reconciliation path (a bare emitCallEnd() is " +
            "silently dropped by the SDK when the socket isn't connected)."
        )
        XCTAssertFalse(
            body.contains("MessageSocketManager.shared.emitCallEnd(callId: superseded.callId)"),
            "rejectSupersededPendingCall must NOT call the raw MessageSocketManager.emitCallEnd " +
            "directly — it bypasses the reason=\"rejected\" tagging and the socket-down deferral " +
            "emitCallReject(callId:) provides."
        )
        XCTAssertTrue(
            body.contains("superseded.callId != newCallId"),
            "rejectSupersededPendingCall must not reject the same call it's about to become (idempotent re-delivery)."
        )
    }

    func test_reportIncomingVoIPCall_busyPath_rejectsSupersededBeforeOverwriting() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "private func endSecondaryVoIPCallWhileBusy(", in: source) else {
            XCTFail("endSecondaryVoIPCallWhileBusy not found"); return
        }
        guard let rejectRange = body.range(of: "rejectSupersededPendingCall(replacingWithCallId: callId)"),
              let overwriteRange = body.range(of: "pendingIncomingCall = waiting") else {
            XCTFail("Expected rejectSupersededPendingCall before the busy-path pendingIncomingCall overwrite"); return
        }
        XCTAssertLessThan(
            rejectRange.lowerBound,
            overwriteRange.lowerBound,
            "reportIncomingVoIPCall must reject any already-waiting call BEFORE overwriting pendingIncomingCall."
        )
    }

    func test_handleIncomingCallNotification_busyPath_rejectsSupersededBeforeOverwriting() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "func handleIncomingCallNotification", in: source) else {
            XCTFail("handleIncomingCallNotification not found"); return
        }
        guard let rejectRange = body.range(of: "rejectSupersededPendingCall(replacingWithCallId: callId)"),
              let overwriteRange = body.range(of: "pendingIncomingCall = IncomingCall(callId: callId, fromUserId: fromUserId") else {
            XCTFail("Expected rejectSupersededPendingCall before the busy-path pendingIncomingCall overwrite"); return
        }
        XCTAssertLessThan(
            rejectRange.lowerBound,
            overwriteRange.lowerBound,
            "handleIncomingCallNotification must reject any already-waiting call BEFORE overwriting pendingIncomingCall."
        )
    }
}

// MARK: - performLocalMediaStart deduplication guard

@MainActor
final class LocalMediaStartHelperTests: XCTestCase {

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

    func test_performLocalMediaStart_helperExists() throws {
        let source = try callManagerSource()
        XCTAssertTrue(
            source.contains("func performLocalMediaStart(isVideo: Bool, callId: String)"),
            "CallManager must have a private performLocalMediaStart(isVideo:callId:) helper to avoid triplication"
        )
    }

    func test_performLocalMediaStart_handlesCancellationError() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "func performLocalMediaStart", in: source) else {
            XCTFail("performLocalMediaStart not found"); return
        }
        XCTAssertTrue(
            body.contains("CancellationError"),
            "performLocalMediaStart must catch CancellationError — media warmup can be cancelled when a call ends mid-flight"
        )
    }

    func test_performLocalMediaStart_degradesOnSimulatorVideoUnsupported() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "func performLocalMediaStart", in: source) else {
            XCTFail("performLocalMediaStart not found"); return
        }
        // #8788 — les replis vers l'audio passent par UN site :
        // `CallVideoFallback.classify` puis `continueAudioOnly`.
        guard let fallback = functionBody(of: "func continueAudioOnly", in: source) else {
            XCTFail("continueAudioOnly not found"); return
        }
        XCTAssertTrue(
            body.contains("CallVideoFallback.classify(error)") && source.contains("case WebRTCError.simulatorVideoUnsupported: return .simulator"),
            "performLocalMediaStart must handle simulatorVideoUnsupported and fall back to audio-only"
        )
        XCTAssertTrue(
            fallback.contains("isVideoEnabled = false"),
            "the audio fallback must set isVideoEnabled = false on video degradation"
        )
    }

    func test_callers_useHelper_notInlineDoCatch() throws {
        let source = try callManagerSource()

        let methods = [
            "private func runOutgoingCallSetup(",
            "private func startRingingPipeline(",
        ]
        for method in methods {
            guard let body = functionBody(of: method, in: source) else {
                XCTFail("\(method) not found"); continue
            }
            XCTAssertFalse(
                body.contains("catch WebRTCError.simulatorVideoUnsupported"),
                "\(method) must not inline the simulatorVideoUnsupported catch — use performLocalMediaStart"
            )
            XCTAssertTrue(
                body.contains("performLocalMediaStart"),
                "\(method) must delegate to performLocalMediaStart"
            )
        }
    }

    func test_performLocalMediaStart_hasLivenessGuardBeforeEndCall() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "func performLocalMediaStart", in: source) else {
            XCTFail("performLocalMediaStart not found"); return
        }
        XCTAssertTrue(
            body.contains("currentCallId == callId"),
            "performLocalMediaStart must guard on currentCallId == callId before mutating state or ending the call"
        )
        guard let guardRange = body.range(of: "currentCallId == callId"),
              let endCallRange = body.range(of: "endCallInternal(") else { return }
        XCTAssertLessThan(
            guardRange.lowerBound,
            endCallRange.lowerBound,
            "Liveness guard must appear before endCallInternal in performLocalMediaStart"
        )
    }
}

// MARK: - Audio interruption always-reactivate guard

/// Verifies that `handleAudioInterruption` ALWAYS re-enables the RTCAudioSession
/// when an interruption ends, regardless of whether iOS includes the
/// `.shouldResume` option hint. iOS frequently omits this hint after alarms,
/// Siri, and GSM calls — relying on it as a gate leaves calls permanently silent.
@MainActor
final class AudioInterruptionReactivationTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    private func interruptionHandlerBody(in source: String) -> String? {
        guard let range = source.range(of: "func handleAudioInterruption(") else { return nil }
        let bodyEnd = [
            source.range(of: "\n    @MainActor\n    private func ", range: range.upperBound..<source.endIndex)?.lowerBound,
            source.range(of: "\n    private func ", range: range.upperBound..<source.endIndex)?.lowerBound,
            source.range(of: "\n    // MARK:", range: range.upperBound..<source.endIndex)?.lowerBound,
        ].compactMap { $0 }.min() ?? source.endIndex
        return String(source[range.lowerBound..<bodyEnd])
    }

    /// `isAudioEnabled = true` must appear OUTSIDE the `shouldResume` branch so
    /// it runs unconditionally when the interruption ends.
    func test_handleAudioInterruption_ended_alwaysEnablesRTC_notGatedOnShouldResume() throws {
        let source = try callManagerSource()
        guard let body = interruptionHandlerBody(in: source) else {
            XCTFail("handleAudioInterruption not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("rtc.isAudioEnabled = true"),
            "handleAudioInterruption must re-enable RTCAudioSession when interruption ends — " +
            "iOS omits shouldResume after alarms/Siri/GSM calls, so reactivation cannot be gated on the hint"
        )
        // Verify reactivation is UNCONDITIONAL (not inside the `.shouldResume` conditional block).
        // The `.shouldResume` branch only affects logging; the `audioSessionQueue.async` block
        // with `isAudioEnabled = true` must fall outside it.
        guard let shouldResumeRange = body.range(of: "shouldResume") else {
            XCTFail("shouldResume check not found — expected conditional log for diagnostic purposes"); return
        }
        guard let enableRange = body.range(of: "rtc.isAudioEnabled = true") else {
            XCTFail("rtc.isAudioEnabled = true not found"); return
        }
        // `audioSessionQueue.async` (the reactivation block) must start AFTER the
        // shouldResume conditional log, not inside it.
        guard let asyncRange = body.range(of: "audioSessionQueue.async") else {
            XCTFail("audioSessionQueue.async not found — interruption handler must use the audio session queue"); return
        }
        XCTAssertGreaterThan(
            asyncRange.lowerBound,
            shouldResumeRange.lowerBound,
            "The audioSessionQueue.async reactivation block must follow (not nest inside) the shouldResume log"
        )
        XCTAssertGreaterThan(
            enableRange.lowerBound,
            shouldResumeRange.lowerBound,
            "rtc.isAudioEnabled = true must appear after the shouldResume check, confirming it is unconditional"
        )
    }

    /// The handler must call `rtc.audioSessionDidActivate` before enabling audio,
    /// because RTCAudioSession requires the system AVAudioSession to be active first.
    func test_handleAudioInterruption_ended_bridgesSystemSessionBeforeEnabling() throws {
        let source = try callManagerSource()
        guard let body = interruptionHandlerBody(in: source) else {
            XCTFail("handleAudioInterruption not found"); return
        }
        XCTAssertTrue(
            body.contains("audioSessionDidActivate"),
            "handleAudioInterruption must call rtc.audioSessionDidActivate(AVAudioSession.sharedInstance()) " +
            "to bridge the system session back into WebRTC before setting isAudioEnabled = true"
        )
        guard let bridgeRange = body.range(of: "audioSessionDidActivate"),
              let enableRange = body.range(of: "isAudioEnabled = true") else { return }
        XCTAssertLessThan(
            bridgeRange.lowerBound,
            enableRange.lowerBound,
            "audioSessionDidActivate must be called before isAudioEnabled = true — " +
            "enabling audio before the bridge causes WebRTC to try to use a deactivated session"
        )
    }

    /// The handler must guard `callState.isActive` to avoid reactivating the audio
    /// session for a notification that arrives after the call has ended.
    func test_handleAudioInterruption_guardsCallStateIsActive() throws {
        let source = try callManagerSource()
        guard let body = interruptionHandlerBody(in: source) else {
            XCTFail("handleAudioInterruption not found"); return
        }
        XCTAssertTrue(
            body.contains("callState.isActive"),
            "handleAudioInterruption must guard callState.isActive — " +
            "the notification can arrive after the call has ended"
        )
    }
}

// MARK: - Audio route change state reconciliation guard

/// Verifies that `handleAudioRouteChange` correctly reconciles the `isSpeaker`
/// flag when the audio route changes externally (Bluetooth connect/disconnect).
@MainActor
final class AudioRouteChangeStateReconciliationTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    private func routeChangeHandlerBody(in source: String) -> String? {
        guard let range = source.range(of: "func handleAudioRouteChange(") else { return nil }
        let bodyEnd = [
            source.range(of: "\n    private func ", range: range.upperBound..<source.endIndex)?.lowerBound,
            source.range(of: "\n    @MainActor\n    private func ", range: range.upperBound..<source.endIndex)?.lowerBound,
            source.range(of: "\n    // MARK:", range: range.upperBound..<source.endIndex)?.lowerBound,
        ].compactMap { $0 }.min() ?? source.endIndex
        return String(source[range.lowerBound..<bodyEnd])
    }

    /// When a new device (Bluetooth, headset) becomes available, `isSpeaker` must
    /// be set to false — iOS automatically routes audio to the new device, and the
    /// UI must reflect that the built-in speaker is no longer active.
    func test_handleAudioRouteChange_newDeviceAvailable_setsSpeakerFalse() throws {
        let source = try callManagerSource()
        guard let body = routeChangeHandlerBody(in: source) else {
            XCTFail("handleAudioRouteChange not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("newDeviceAvailable"),
            "handleAudioRouteChange must handle the .newDeviceAvailable case"
        )
        XCTAssertTrue(
            body.contains("isSpeaker = false"),
            "handleAudioRouteChange must set isSpeaker = false when a new audio device connects — " +
            "iOS routes to the new device automatically and the UI speaker button must reflect this"
        )
    }

    /// When a device is removed (Bluetooth disconnect, headset unplug), iOS routes
    /// back to the built-in receiver. We must re-apply the current `isSpeaker`
    /// preference so `applySpeakerRoute` ensures the correct output port is set.
    func test_handleAudioRouteChange_oldDeviceUnavailable_reappliesSpeakerRoute() throws {
        let source = try callManagerSource()
        guard let body = routeChangeHandlerBody(in: source) else {
            XCTFail("handleAudioRouteChange not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("oldDeviceUnavailable"),
            "handleAudioRouteChange must handle the .oldDeviceUnavailable case"
        )
        guard let oldDeviceRange = body.range(of: "oldDeviceUnavailable") else { return }
        let afterOldDevice = String(body[oldDeviceRange.upperBound...])
        XCTAssertTrue(
            afterOldDevice.contains("applySpeakerRoute()"),
            "handleAudioRouteChange must call applySpeakerRoute() after a device becomes unavailable — " +
            "this re-applies the user's speaker preference to the newly-selected built-in route"
        )
    }

    /// The `.override` case (our own `overrideOutputAudioPort` call) must NOT
    /// call `applySpeakerRoute()` again — doing so would create an infinite loop
    /// (applySpeakerRoute → override → routeChange → applySpeakerRoute → …).
    func test_handleAudioRouteChange_override_doesNotCallApplySpeakerRoute() throws {
        let source = try callManagerSource()
        guard let body = routeChangeHandlerBody(in: source) else {
            XCTFail("handleAudioRouteChange not found"); return
        }
        XCTAssertTrue(
            body.contains("override"),
            "handleAudioRouteChange must handle the .override case"
        )
        guard let overrideRange = body.range(of: "case .override") else {
            XCTFail(".override case not found"); return
        }
        // Find the end of the .override case block (the `default:` label or next case).
        let afterOverride = String(body[overrideRange.upperBound...])
        let boundaries = [
            afterOverride.range(of: "\n        case ")?.lowerBound,
            afterOverride.range(of: "\n        default:")?.lowerBound,
        ].compactMap { $0 }.min()
        guard let endIdx = boundaries else { return }
        let overrideBlock = String(afterOverride[afterOverride.startIndex..<endIdx])
        XCTAssertFalse(
            overrideBlock.contains("applySpeakerRoute()"),
            ".override case must not call applySpeakerRoute() — doing so creates a " +
            "recursive route-change loop (override fires a routeChange notification)"
        )
    }
}

// MARK: - applyNegotiationRole epoch reset guard

/// Verifies that `applyNegotiationRole` resets the negotiation epoch (negotiationId)
/// to zero at the start of each call. Without this reset, a lingering high-water
/// mark from the previous call would cause the first offer of the new call to be
/// rejected as "stale" — silently breaking call setup.
@MainActor
final class NegotiationEpochResetTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    private func functionBody(of signature: String, in source: String) -> String? {
        guard let range = source.range(of: signature) else { return nil }
        let nextBoundary = [
            source.range(of: "\n    func ", range: range.upperBound..<source.endIndex)?.lowerBound,
            source.range(of: "\n    private func ", range: range.upperBound..<source.endIndex)?.lowerBound,
            source.range(of: "\n    @MainActor\n    private func ", range: range.upperBound..<source.endIndex)?.lowerBound,
            source.range(of: "\n    // MARK:", range: range.upperBound..<source.endIndex)?.lowerBound,
        ].compactMap { $0 }.min() ?? source.endIndex
        return String(source[range.lowerBound..<nextBoundary])
    }

    /// `applyNegotiationRole` must reset `negotiationId` to 0 so the new call
    /// starts from a clean epoch. If it did not reset, a negotiationId of (say) 5
    /// from the last call would reject any offer with generation < 5 as stale.
    func test_applyNegotiationRole_resetsNegotiationIdToZero() throws {
        let source = try callManagerSource()
        guard let body = functionBody(of: "func applyNegotiationRole()", in: source) else {
            XCTFail("applyNegotiationRole not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("sdpSignaler.resetEpoch()"),
            "applyNegotiationRole must reset negotiationId to 0 — without this reset, a " +
            "high-water mark from the previous call rejects the first offer of the new call"
        )
    }

    /// `applyNegotiationRole` must be called from the call setup paths so the
    /// epoch is always clean at the start of any call.
    func test_applyNegotiationRole_isCalledFromStartCall() throws {
        let source = try callManagerSource()
        guard let startCallRange = source.range(of: "func startCall(") else {
            XCTFail("startCall not found"); return
        }
        let bodyEnd = [
            source.range(of: "\n    func ", range: startCallRange.upperBound..<source.endIndex)?.lowerBound,
            source.range(of: "\n    // MARK:", range: startCallRange.upperBound..<source.endIndex)?.lowerBound,
        ].compactMap { $0 }.min() ?? source.endIndex
        let startCallBody = String(source[startCallRange.lowerBound..<bodyEnd])
        XCTAssertTrue(
            startCallBody.contains("applyNegotiationRole()"),
            "startCall must call applyNegotiationRole() to reset the epoch for the new outgoing call"
        )
    }

    /// The `acceptIncomingNegotiation` function must advance the high-water mark
    /// when accepting a signal, so stale duplicates from a churned socket are
    /// rejected by `isStaleNegotiation`.
    func test_acceptIncomingNegotiation_advancesHighWaterMark() throws {
        let source = try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallCollaborators/CallSdpSignaler.swift")
        guard let body = functionBody(of: "func acceptIncomingNegotiation(_ generation: Int, isOffer: Bool = false)", in: source) else {
            XCTFail("acceptIncomingNegotiation not found"); return
        }
        XCTAssertTrue(
            body.contains("negotiationId = max(negotiationId, generation)"),
            "acceptIncomingNegotiation must advance negotiationId to max(current, incoming) so " +
            "stale signals from a churned socket buffer are rejected as generations < highWaterMark"
        )
    }
}

// MARK: - endCallInternal teardown ordering guards

/// Guards the ordering of critical teardown steps in `endCallInternal`. Out-of-order
/// teardown has caused audio ghosts (audio session deactivated before WebRTC closed
/// → WebRTC tries to use an inactive session), state mismatches (UI transitions to
/// `.ended` while WebRTC is still running → reconnection watchdog fires on a closed
/// call), and TURN credential leaks (refresh task not cancelled → timer fires and
/// re-arms credentials on a dead call).
@MainActor
final class EndCallInternalTeardownOrderTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    private func endCallInternalBody(in source: String) -> String? {
        guard let funcRange = source.range(of: "func endCallInternal") else { return nil }
        let bodyEnd = source.range(of: "\n    // MARK:", range: funcRange.upperBound..<source.endIndex)?.lowerBound
            ?? source.endIndex
        return String(source[funcRange.lowerBound..<bodyEnd])
    }

    /// #11522 — the teardown reads as named steps, called from `endCallInternal`
    /// itself and in the order the single body used: call-scoped work stopped,
    /// analytics snapshot, per-call state reset, WebRTC closed, then the settle.
    func test_endCallInternal_runsItsTeardownStepsInOrder() throws {
        let source = try callManagerSource()
        guard let start = source.range(of: "func endCallInternal(reason: CallEndReason, reportsAnalytics: Bool = true) {"),
              let end = source.range(of: "\n    }\n", range: start.upperBound..<source.endIndex) else {
            return XCTFail("endCallInternal not found")
        }
        let body = String(source[start.upperBound..<end.lowerBound])
        let steps = ["cancelCallScopedWork()", "emitCallAnalyticsIfNeeded(reason: reason, reports: reportsAnalytics)",
                     "resetPerCallState()", "webRTCService.close()", "callState = .ended(reason: reason)", "scheduleEndedSettle()"]
        let positions = steps.compactMap { body.range(of: $0)?.lowerBound }
        XCTAssertEqual(positions.count, steps.count, "endCallInternal must call every teardown step itself")
        XCTAssertEqual(positions, positions.sorted(), "the teardown steps must keep their order")
        for step in ["fileprivate func cancelCallScopedWork() {", "fileprivate func resetPerCallState() {", "fileprivate func scheduleEndedSettle() {"] {
            XCTAssertEqual(source.components(separatedBy: step).count - 1, 1, "\(step) must exist once")
        }
    }

    /// The TURN credential refresh task must be cancelled in `endCallInternal`.
    /// Without this, the scheduled refresh fires after teardown, re-registers
    /// stale ICE credentials, and logs confusing "TURN refreshed for call X"
    /// messages when no call is active.
    func test_endCallInternal_cancelsTurnRefreshTask() throws {
        let source = try callManagerSource()
        guard let body = endCallInternalBody(in: source) else {
            XCTFail("endCallInternal not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("turnCredentials.cancelAll()"),
            "endCallInternal must cancel the TURN refresh and its watchdog to stop TURN credential " +
            "refreshes on a dead call."
        )
        let turnCredentials = try AppSourceGuard.unit(
            "Meeshy/Features/Call/Services/CallCollaborators/CallTurnCredentials.swift")
        guard let cancelAll = DeclarationBodyScanner.body(containing: "func cancelAll()", in: turnCredentials) else {
            XCTFail("CallTurnCredentials.cancelAll() not found in CallTurnCredentials.swift"); return
        }
        XCTAssertTrue(
            cancelAll.contains("turnRefreshTask?.cancel()") && cancelAll.contains("turnRefreshTask = nil"),
            "cancelAll must cancel turnRefreshTask and nil it to release the Task object."
        )
    }

    /// ICE candidates buffered while the socket was down must be cleared in
    /// `endCallInternal`. Leftover candidates would be flushed on the NEXT call's
    /// socket reconnect — adding stale candidates to a different peer connection.
    func test_endCallInternal_clearsPendingIceCandidates() throws {
        let source = try callManagerSource()
        guard let body = endCallInternalBody(in: source) else {
            XCTFail("endCallInternal not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("pendingIceCandidates = []"),
            "endCallInternal must clear pendingIceCandidates to prevent stale candidates " +
            "from being flushed to the next call's peer connection."
        )
    }

    /// A buffered SDP offer that arrived while the user was deciding to answer
    /// must be cleared in `endCallInternal`. Without this reset, starting a new
    /// incoming call immediately reuses the old offer for a different peer.
    func test_endCallInternal_clearsPendingRemoteOffer() throws {
        let source = try callManagerSource()
        guard let body = endCallInternalBody(in: source) else {
            XCTFail("endCallInternal not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("pendingRemoteOffer = nil"),
            "endCallInternal must clear pendingRemoteOffer to prevent a stale SDP offer " +
            "from being applied to the next incoming call."
        )
    }

    /// `webRTCService.close()` must be called BEFORE `callState = .ended(reason:)`.
    /// If the state transitions first, a reactive observer (e.g. the reliability
    /// monitor's reconnecting watchdog) may fire its final `endCallInternal` while
    /// WebRTC is still active, sending ICE restart offers on a terminating session.
    func test_endCallInternal_closesWebRTCBeforeTransitioningToEnded() throws {
        let source = try callManagerSource()
        guard let body = endCallInternalBody(in: source) else {
            XCTFail("endCallInternal not found in CallManager.swift"); return
        }
        guard let closeIdx = body.range(of: "webRTCService.close()")?.lowerBound else {
            XCTFail("webRTCService.close() not found in endCallInternal body"); return
        }
        guard let endedIdx = body.range(of: "callState = .ended(reason: reason)")?.lowerBound else {
            XCTFail("callState = .ended(reason: reason) not found in endCallInternal body"); return
        }
        XCTAssertTrue(
            closeIdx < endedIdx,
            "webRTCService.close() must precede `callState = .ended` — transitioning state " +
            "first allows observers to fire while WebRTC is still active."
        )
    }

    /// `deactivateAudioSession()` must be called BEFORE `callState = .ended(reason:)`.
    /// The audio deactivation triggers a CallKit `provider:didDeactivate:` callback
    /// which in turn resets the RTCAudioSession — this must complete while the call
    /// is still in an active-teardown state, not after the UI has fully transitioned.
    func test_endCallInternal_deactivatesAudioBeforeTransitioningToEnded() throws {
        let source = try callManagerSource()
        guard let body = endCallInternalBody(in: source) else {
            XCTFail("endCallInternal not found in CallManager.swift"); return
        }
        guard let deactivateIdx = body.range(of: "deactivateAudioSession()")?.lowerBound else {
            XCTFail("deactivateAudioSession() not found in endCallInternal body"); return
        }
        guard let endedIdx = body.range(of: "callState = .ended(reason: reason)")?.lowerBound else {
            XCTFail("callState = .ended(reason: reason) not found in endCallInternal body"); return
        }
        XCTAssertTrue(
            deactivateIdx < endedIdx,
            "deactivateAudioSession() must precede `callState = .ended` — the audio deactivation " +
            "path must complete before the UI observes the terminal state."
        )
    }
}

