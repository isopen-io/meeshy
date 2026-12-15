import XCTest
import MeeshySDK
@testable import Meeshy

// MARK: - failCall() active-call guard

/// Audit 2026-07-08 — `failCall()` is the shared teardown for every async
/// failure path (SDP offer/answer handling, connecting watchdog, server
/// call:error). Several of its call sites only re-check `currentCallId ==
/// callId` for liveness, and `currentCallId` stays populated for ~1.5s after
/// a local hangup. Without a `callState.isActive` guard — the same guard its
/// siblings `endCall()` and `handleRemoteEnd()` already carry — an in-flight
/// SDP failure that lands during that settle window calls `failCall()` on an
/// already-ended call, and `endCallInternal(.failed(...))` overwrites the
/// real end reason (`.local`/`.missed`/`.rejected`) with `.failed` in the UI,
/// the UserDefaults snapshot, and the gateway call-history record.
@MainActor
final class FailCallActiveGuardTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    private func failCallBody(in source: String) -> String? {
        guard let funcRange = source.range(of: "func failCall(") else { return nil }
        let bodyEnd = source.range(
            of: "\n    func endCallInternal",
            range: funcRange.upperBound..<source.endIndex
        )?.lowerBound ?? source.endIndex
        return String(source[funcRange.lowerBound..<bodyEnd])
    }

    func test_failCall_guardsCallStateIsActive() throws {
        let source = try callManagerSource()
        guard let body = failCallBody(in: source) else {
            XCTFail("failCall not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("guard callState.isActive else { return }"),
            "failCall must guard callState.isActive — async call sites only check " +
            "currentCallId == callId, which stays true during the ~1.5s settle window after " +
            "a local hangup. Without this guard, an in-flight failure after hangup silently " +
            "overwrites the real end reason (.local/.missed/.rejected) with .failed."
        )
    }

    /// The guard must be the FIRST statement — before the CallKit `.failed`
    /// report and before the `call:end` re-emit — matching `endCall()`'s
    /// style. A guard placed later would still let a stale failure report
    /// `.failed` to CallKit or re-emit `call:end` for a call already torn
    /// down.
    func test_failCall_guardPrecedesCallKitReportAndEmit() throws {
        let source = try callManagerSource()
        guard let body = failCallBody(in: source) else {
            XCTFail("failCall not found in CallManager.swift"); return
        }
        guard let guardRange = body.range(of: "guard callState.isActive else { return }") else {
            XCTFail("guard callState.isActive not found in failCall body"); return
        }
        guard let reportRange = body.range(of: "callProvider.reportCall") else {
            XCTFail("callProvider.reportCall not found in failCall body"); return
        }
        guard let emitRange = body.range(of: "abandonOnServer(cause:") else {
            XCTFail("abandonOnServer not found in failCall body"); return
        }
        XCTAssertLessThan(
            guardRange.lowerBound, reportRange.lowerBound,
            "the isActive guard must precede the CallKit .failed report"
        )
        XCTAssertLessThan(
            guardRange.lowerBound, emitRange.lowerBound,
            "the isActive guard must precede the server signal"
        )
    }
}

// MARK: - Vague 158: toggleVideo must not re-acquire the camera while CallKit
// is holding the call or the OS has suspended capture.

/// Audit finding: `applyCameraSuspension`, `handleHold`, and
/// `applySurvivalVideoSend` all treat `isVideoSuspendedByHold` /
/// `isVideoSuspendedByCaptureInterruption` as "no camera access right now" —
/// `applySurvivalVideoSend` explicitly refuses to resume video while either
/// flag is set. `toggleVideo()`, the user-facing manual video button, had no
/// such guard: a hold→toggle-off→toggle-on sequence (an ordinary double-tap
/// while the CallKit hold banner is up) called `upgradeToVideo()`
/// unconditionally — acquiring the camera, notifying CallKit `hasVideo: true`,
/// and telling the peer "camera active" while the call was still on hold.
final class CallManagerToggleVideoHoldSuspensionGuardTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    private func toggleVideoBody(in source: String) throws -> String {
        guard let funcRange = source.range(of: "func toggleVideo()") else {
            XCTFail("toggleVideo() not found in CallManager.swift")
            return ""
        }
        let bodyEnd = source.range(
            of: "func switchCamera()",
            range: funcRange.upperBound..<source.endIndex
        )?.lowerBound ?? source.endIndex
        return String(source[funcRange.lowerBound..<bodyEnd])
    }

    func test_toggleVideo_guardsHoldAndCaptureSuspensionBeforeUpgrading() throws {
        let body = try toggleVideoBody(in: try callManagerSource())
        XCTAssertTrue(
            body.contains("call.isVideoSuspendedByHold || call.isVideoSuspendedByCaptureInterruption"),
            "toggleVideo must check isVideoSuspendedByHold/isVideoSuspendedByCaptureInterruption " +
            "before actuating — mirrors the guard applySurvivalVideoSend already applies for the " +
            "automatic survival-recovery path."
        )
    }

    func test_toggleVideo_holdGuardOnlyBlocksTurningVideoOn() throws {
        let body = try toggleVideoBody(in: try callManagerSource())
        guard let guardRange = body.range(
            of: "if target, call.isVideoSuspendedByHold || call.isVideoSuspendedByCaptureInterruption"
        ) else {
            XCTFail("expected `if target, ...` guard — turning video OFF while on hold must " +
                     "remain a normal downgrade, only re-enabling is unsafe mid-hold")
            return
        }
        XCTAssertFalse(guardRange.isEmpty)
    }

    func test_toggleVideo_holdGuardPrecedesUpgradeToVideo() throws {
        let body = try toggleVideoBody(in: try callManagerSource())
        guard let guardRange = body.range(
            of: "isVideoSuspendedByHold || call.isVideoSuspendedByCaptureInterruption"
        ) else {
            XCTFail("hold/capture-interruption guard not found in toggleVideo"); return
        }
        guard let upgradeRange = body.range(of: "call.webRTCService.upgradeToVideo()"),
              let actuationGate = body.range(of: "guard await self.videoToggleMayActuate(target: target) else { return }"),
              let gateDeclaration = body.range(of: "private func videoToggleMayActuate(target: Bool) async -> Bool {") else {
            XCTFail("upgradeToVideo() or its actuation gate not found in toggleVideo"); return
        }
        XCTAssertLessThan(actuationGate.lowerBound, upgradeRange.lowerBound,
                          "toggleVideo must await its actuation gate before upgradeToVideo()")
        XCTAssertLessThan(
            gateDeclaration.lowerBound, guardRange.lowerBound,
            "the hold/capture-interruption guard must run before upgradeToVideo() acquires the " +
            "camera — otherwise a re-enable tap during a CallKit hold starts capture and " +
            "renegotiates with the peer while the call is still on hold."
        )
    }

    func test_toggleVideo_holdGuardReturnsWithoutFallingThroughToPermissionCheck() throws {
        let body = try toggleVideoBody(in: try callManagerSource())
        guard let guardRange = body.range(
            of: "if target, call.isVideoSuspendedByHold || call.isVideoSuspendedByCaptureInterruption"
        ) else {
            XCTFail("hold/capture-interruption guard not found in toggleVideo"); return
        }
        let searchStart = guardRange.upperBound
        guard let closeRange = body.range(of: "\n        }", range: searchStart..<body.endIndex) else {
            XCTFail("guard block close brace not found"); return
        }
        let guardBlock = String(body[guardRange.lowerBound..<closeRange.upperBound])
        XCTAssertTrue(
            guardBlock.contains("return"),
            "the hold/capture-interruption guard must return early, never falling through to " +
            "MediaPermissionCoordinator.ensureCamera / upgradeToVideo."
        )
    }
}

//
// Vague 159 — audit finding: `switchCamera()`/`selectCamera(id:)` are the two
// sibling camera-actuation entry points that serialize on the exact same task
// chain as `toggleVideo()`/`handleHold()` (doc-comments in the source say so
// explicitly), but Vague 158 only added the hold/capture-interruption guard to
// `toggleVideo()`. A camera-flip tap queued during a CallKit hold ran after the
// hold's downgrade completed and unconditionally reacquired the physical
// camera (`capturer.startCapture`) even though the transceiver stayed
// recvOnly — the same false "camera active" signal Vague 158 closed for the
// manual video toggle, on a sibling actuator it didn't cover. Not exercised
// behaviorally (RTCCameraVideoCapturer needs real hardware): source-level
// guard, same pattern as CallManagerToggleVideoHoldSuspensionGuardTests above.
//
@MainActor
final class CallManagerCameraActuationHoldSuspensionGuardTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    private func switchCameraBody(in source: String) throws -> String {
        guard let funcRange = source.range(of: "func switchCamera() {") else {
            XCTFail("switchCamera() not found in CallManager.swift")
            return ""
        }
        let bodyEnd = source.range(
            of: "func refreshAvailableCameras()",
            range: funcRange.upperBound..<source.endIndex
        )?.lowerBound ?? source.endIndex
        return String(source[funcRange.lowerBound..<bodyEnd])
    }

    private func selectCameraBody(in source: String) throws -> String {
        guard let funcRange = source.range(of: "func selectCamera(id: String) {") else {
            XCTFail("selectCamera(id:) not found in CallManager.swift")
            return ""
        }
        let bodyEnd = source.range(
            of: "protocol CallCameraActuatorProviding",
            range: funcRange.upperBound..<source.endIndex
        )?.lowerBound ?? source.endIndex
        return String(source[funcRange.lowerBound..<bodyEnd])
    }

    // MARK: - switchCamera()

    func test_switchCamera_guardsHoldAndCaptureSuspensionBeforeActuating() throws {
        let body = try switchCameraBody(in: try callManagerSource())
        XCTAssertTrue(
            body.contains("call.isVideoSuspendedByHold || call.isVideoSuspendedByCaptureInterruption"),
            "switchCamera must check isVideoSuspendedByHold/isVideoSuspendedByCaptureInterruption " +
            "before actuating — mirrors the guard toggleVideo() applies (Vague 158) for the same " +
            "camera-actuation task chain."
        )
    }

    func test_switchCamera_holdGuardPrecedesUnderlyingSwitch() throws {
        let body = try switchCameraBody(in: try callManagerSource())
        guard let guardRange = body.range(
            of: "isVideoSuspendedByHold || call.isVideoSuspendedByCaptureInterruption"
        ) else {
            XCTFail("hold/capture-interruption guard not found in switchCamera"); return
        }
        guard let actuationRange = body.range(of: "call.webRTCService.switchCamera {") else {
            XCTFail("webRTCService.switchCamera call not found in switchCamera"); return
        }
        XCTAssertLessThan(
            guardRange.lowerBound, actuationRange.lowerBound,
            "the hold/capture-interruption guard must run before webRTCService.switchCamera " +
            "reacquires the camera — otherwise a flip tap queued during a CallKit hold runs after " +
            "the hold's downgrade completes and silently turns the camera back on."
        )
    }

    func test_switchCamera_holdGuardRevertsOptimisticMirrorAndReturns() throws {
        let body = try switchCameraBody(in: try callManagerSource())
        guard let guardRange = body.range(
            of: "if call.isVideoSuspendedByHold || call.isVideoSuspendedByCaptureInterruption {"
        ) else {
            XCTFail("hold/capture-interruption guard block not found in switchCamera"); return
        }
        guard let closeRange = body.range(of: "\n            }", range: guardRange.upperBound..<body.endIndex) else {
            XCTFail("guard block close brace not found"); return
        }
        let guardBlock = String(body[guardRange.lowerBound..<closeRange.upperBound])
        XCTAssertTrue(
            guardBlock.contains("call.isUsingFrontCamera = previousFrontCamera"),
            "the guard must revert the optimistic mirror flag — otherwise a blocked flip leaves " +
            "isUsingFrontCamera desynced from the camera actually in use."
        )
        XCTAssertTrue(
            guardBlock.contains("return"),
            "the hold/capture-interruption guard must return early, never falling through to " +
            "webRTCService.switchCamera."
        )
    }

    // MARK: - L6-1 (2026-08-25) — REVERSAL of the Vague 160 extension.
    //
    // Vague 160 added `isVideoSuspended` to these two guards on the premise that
    // the survival layer shared the hold/capture-interruption contract ("camera
    // stopped, isVideoEnabled left true"). That premise DIED with L6-1: survival
    // no longer stops the capture, it pins the ENCODER to a 2 fps floor. The
    // camera keeps running for the whole degraded episode, so keeping the flag
    // in this guard made flipping front/back INERT — the optimistic mirror flag
    // was silently reverted and `webRTCService.switchCamera` never ran, for a
    // camera that was live the entire time.
    //
    // NEGATIVE guard: it must fail again if `isVideoSuspended` is folded back
    // into either camera-actuation guard. Anchored on the literal `if self.
    // isVideoSuspended ||` head of the reintroduced condition so the L6-1
    // EXPLANATORY comment in the source (which names the flag on purpose) does
    // not satisfy it.

    func test_switchCamera_doesNotGuardOnSurvivalFreeze() throws {
        let body = try switchCameraBody(in: try callManagerSource())
        XCTAssertFalse(
            body.contains("if self.isVideoSuspended ||"),
            "switchCamera must NOT gate on isVideoSuspended: since L6-1 the network-survival layer " +
            "freezes the encoder without releasing the camera, so gating here makes a camera flip " +
            "inert (silent revert of isUsingFrontCamera) for the whole degraded episode. Only " +
            "isVideoSuspendedByHold / isVideoSuspendedByCaptureInterruption mean 'no camera'."
        )
    }

    // MARK: - selectCamera(id:)

    func test_selectCamera_guardsHoldAndCaptureSuspensionBeforeActuating() throws {
        let body = try selectCameraBody(in: try callManagerSource())
        XCTAssertTrue(
            body.contains("call.isVideoSuspendedByHold || call.isVideoSuspendedByCaptureInterruption"),
            "selectCamera(id:) must check isVideoSuspendedByHold/isVideoSuspendedByCaptureInterruption " +
            "before actuating — same capturer, same task chain as switchCamera()."
        )
    }

    func test_selectCamera_holdGuardPrecedesUnderlyingSwitch() throws {
        let body = try selectCameraBody(in: try callManagerSource())
        guard let guardRange = body.range(
            of: "isVideoSuspendedByHold || call.isVideoSuspendedByCaptureInterruption"
        ) else {
            XCTFail("hold/capture-interruption guard not found in selectCamera"); return
        }
        guard let actuationRange = body.range(of: "call.webRTCService.switchToCamera(uniqueID: id)") else {
            XCTFail("webRTCService.switchToCamera call not found in selectCamera"); return
        }
        XCTAssertLessThan(
            guardRange.lowerBound, actuationRange.lowerBound,
            "the hold/capture-interruption guard must run before webRTCService.switchToCamera " +
            "reacquires the camera."
        )
    }

    func test_selectCamera_holdGuardRevertsOptimisticStateAndReturns() throws {
        let body = try selectCameraBody(in: try callManagerSource())
        guard let guardRange = body.range(
            of: "if call.isVideoSuspendedByHold || call.isVideoSuspendedByCaptureInterruption {"
        ) else {
            XCTFail("hold/capture-interruption guard block not found in selectCamera"); return
        }
        guard let closeRange = body.range(of: "\n            }", range: guardRange.upperBound..<body.endIndex) else {
            XCTFail("guard block close brace not found"); return
        }
        let guardBlock = String(body[guardRange.lowerBound..<closeRange.upperBound])
        XCTAssertTrue(
            guardBlock.contains("call.selectedCameraId = previousSelectedCameraId"),
            "the guard must revert the optimistic picker selection."
        )
        XCTAssertTrue(
            guardBlock.contains("call.isUsingFrontCamera = previousFrontCamera"),
            "the guard must revert the optimistic mirror flag."
        )
        XCTAssertTrue(
            guardBlock.contains("return"),
            "the hold/capture-interruption guard must return early, never falling through to " +
            "webRTCService.switchToCamera."
        )
    }

    // MARK: - L6-1: same reversal as switchCamera() above, same reason.

    func test_selectCamera_doesNotGuardOnSurvivalFreeze() throws {
        let body = try selectCameraBody(in: try callManagerSource())
        XCTAssertFalse(
            body.contains("if self.isVideoSuspended ||"),
            "selectCamera(id:) must NOT gate on isVideoSuspended either — same capturer, same task " +
            "chain, same L6-1 reason: a frozen encoder still owns a running camera, so gating here " +
            "reverts the picker selection without ever actuating."
        )
    }
}
