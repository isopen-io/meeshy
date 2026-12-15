import XCTest
import MeeshySDK
@testable import Meeshy

// MARK: - Bubble Position State (Call Banner Swipe-to-Collapse)

@MainActor
final class CallManagerBubblePositionTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    func test_bubbleEdge_defaultsToTrailing() {
        XCTAssertEqual(CallManager.shared.bubbleEdge, .trailing)
    }

    func test_bubbleVerticalFraction_defaultsNearTop() {
        XCTAssertEqual(CallManager.shared.bubbleVerticalFraction, 0.08, accuracy: 0.0001)
    }

    func test_bubbleSizeTier_defaultsToSmallVignette() {
        XCTAssertEqual(CallManager.shared.bubbleSizeTier, .small)
    }

    /// `resetEndedStateForNewCall` is private and touches live singleton/CallKit
    /// state — exercising it end-to-end would require mocking WebRTC/CallKit far
    /// beyond this feature's scope. Source-guard instead (same technique as
    /// `AudioRouteChangeStateReconciliationTests` above in this file): assert the
    /// reset lines exist in the function body, so a new call never inherits the
    /// previous call's dragged bubble position.
    func test_resetEndedStateForNewCall_resetsBubblePositionToDefaults() throws {
        let source = try callManagerSource()
        guard let range = source.range(of: "func resetEndedStateForNewCall()") else {
            XCTFail("resetEndedStateForNewCall not found in CallManager.swift"); return
        }
        let bodyEnd = source.range(
            of: "\n    /// Starts an outgoing call",
            range: range.upperBound..<source.endIndex
        )?.lowerBound ?? source.endIndex
        let body = String(source[range.lowerBound..<bodyEnd])
        XCTAssertTrue(
            body.contains("bubbleEdge = .trailing"),
            "resetEndedStateForNewCall must reset bubbleEdge to .trailing so a new call starts at the default bubble position"
        )
        XCTAssertTrue(
            body.contains("bubbleVerticalFraction = 0.08"),
            "resetEndedStateForNewCall must reset bubbleVerticalFraction to its default — a new call must not inherit the previous call's dragged position"
        )
    }

    /// `resetEndedStateForNewCall`'s reset (above) only fires if a new call
    /// starts WITHIN the 1.5s post-hangup settle window (`callState` still
    /// `.ended`). The ordinary case — any call started later, once
    /// `callState` has already settled to `.idle` — never reaches that guard.
    /// `endCallInternal` has an existing "reset inconditionnel" block (video
    /// state) for exactly this reason; the bubble reset must live there too,
    /// unconditionally, not only in the conditional settle-window path.
    func test_endCallInternal_resetsBubblePositionUnconditionally() throws {
        let source = try callManagerSource()
        guard let caller = DeclarationBodyScanner.body(containing: "func endCallInternal(reason: CallEndReason", in: source),
              let body = DeclarationBodyScanner.body(containing: "fileprivate func resetPerCallState()", in: source) else {
            XCTFail("endCallInternal or resetPerCallState not found in the CallManager unit"); return
        }
        XCTAssertTrue(caller.contains("resetPerCallState()"), "endCallInternal must reset the per-call state unconditionally")
        XCTAssertTrue(
            body.contains("bubbleEdge = .trailing"),
            "endCallInternal must unconditionally reset bubbleEdge to .trailing — otherwise a call started " +
            "more than 1.5s after the previous one silently inherits its dragged bubble position"
        )
        XCTAssertTrue(
            body.contains("bubbleVerticalFraction = 0.08"),
            "endCallInternal must unconditionally reset bubbleVerticalFraction to its default"
        )
    }
}

// MARK: - Renegotiation Task Serialization

/// Audit finding: `videoToggleTask`, `holdVideoTask`, and `survivalVideoTask` chain
/// onto each other's `.value` before actuating a video transition (see the
/// doc-comment on `survivalVideoTask`), but `iceRestartTask` — a fourth path that
/// also calls into `webRTCService.createOffer()` via `performICERestart()` — was
/// never part of that chain. `P2PWebRTCClient.createOffer()` has no re-entrancy
/// guard: a second concurrent call re-enters `pc.offer(for:)`/`setLocalDescription`
/// while the first is still in flight, corrupting the perfect-negotiation glare
/// guard. This is directly reachable: a `CXSetHeldCallAction` (hold) firing at the
/// same moment as an `NWPathMonitor` interface change (Wi-Fi↔cellular handoff, the
/// exact trigger a GSM call causes) fires `handleHold`'s renegotiation and
/// `attemptReconnection`'s ICE-restart renegotiation concurrently.
///
/// These are source-level guards (same technique as `CallManagerEarlyJoinTests`
/// above): exercising the actual concurrent-Task race end-to-end would require
/// mocking WebRTC's async continuation timing, far beyond this feature's scope.
@MainActor
final class CallManagerRenegotiationSerializationTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    private func body(from startMarker: String, to endMarker: String, in source: String) throws -> String {
        guard let start = source.range(of: startMarker) else {
            XCTFail("Marker not found: \(startMarker)")
            throw XCTSkip()
        }
        let end = source.range(of: endMarker, range: start.upperBound..<source.endIndex)?.lowerBound
            ?? source.endIndex
        return String(source[start.lowerBound..<end])
    }

    // MARK: scheduleICERestart must await the video-transition family

    func test_scheduleICERestart_awaitsVideoToggleTask() throws {
        let body = try body(
            from: "func scheduleICERestart(attempt: Int, backoffSeconds: Double) {",
            to: "func flushPendingIceCandidates() {",
            in: try callManagerSource()
        )
        XCTAssertTrue(
            body.contains("await inFlight.settle()") || body.contains("await inFlight.settle()"),
            "scheduleICERestart must await the in-flight videoToggleTask before calling performICERestart() — " +
            "otherwise a manual video toggle and an ICE restart can call createOffer() concurrently."
        )
    }

    func test_scheduleICERestart_awaitsHoldVideoTask() throws {
        let body = try body(
            from: "func scheduleICERestart(attempt: Int, backoffSeconds: Double) {",
            to: "func flushPendingIceCandidates() {",
            in: try callManagerSource()
        )
        XCTAssertTrue(
            body.contains("await inFlight.settle()"),
            "scheduleICERestart must await the in-flight holdVideoTask before calling performICERestart() — " +
            "a CallKit hold and a WiFi↔cellular-triggered ICE restart can otherwise race createOffer()."
        )
    }

    func test_scheduleICERestart_awaitsSurvivalVideoTask() throws {
        let body = try body(
            from: "func scheduleICERestart(attempt: Int, backoffSeconds: Double) {",
            to: "func flushPendingIceCandidates() {",
            in: try callManagerSource()
        )
        XCTAssertTrue(
            body.contains("await inFlight.settle()"),
            "scheduleICERestart must await the in-flight survivalVideoTask before calling performICERestart()."
        )
    }

    /// `.cancel()` alone is cooperative and `createOffer()`/`performICERestart()`
    /// have no `Task.isCancelled` checks — without also awaiting the PREVIOUS
    /// `iceRestartTask` instance, a coalesced reconnect trigger (same `attempt`,
    /// `attemptReconnection`'s `.coalesce` path) can re-arm this task while the
    /// previous one is still mid-flight inside `createOffer()`, and both can call
    /// `pc.offer(for:)`/`setLocalDescription` concurrently — the exact race this
    /// PR fixes for the other three video-transition tasks, left open here.
    func test_scheduleICERestart_awaitsPreviousIceRestartTask() throws {
        let body = try body(
            from: "func scheduleICERestart(attempt: Int, backoffSeconds: Double) {",
            to: "func flushPendingIceCandidates() {",
            in: try callManagerSource()
        )
        XCTAssertTrue(
            body.contains("await inFlight.settle()") || body.contains("await inFlight.settle()"),
            "scheduleICERestart must await the PREVIOUS in-flight iceRestartTask (not just .cancel() it) before " +
            "calling performICERestart() — cancellation is cooperative and createOffer() has no isCancelled check."
        )
    }

    // MARK: The video-transition family must await iceRestartTask

    func test_toggleVideo_awaitsIceRestartTask() throws {
        let body = try body(
            from: "func toggleVideo() {",
            to: "func switchCamera() {",
            in: try callManagerSource()
        )
        XCTAssertTrue(
            body.contains("await inFlight.settle()") || body.contains("await inFlight.settle()"),
            "toggleVideo must await the in-flight iceRestartTask before calling createOffer() — otherwise a " +
            "manual A/V toggle landing mid-ICE-restart runs two concurrent renegotiations."
        )
    }

    func test_handleHold_holdBranch_awaitsIceRestartTask() throws {
        let fullBody = try body(
            from: "func handleHold(_ isOnHold: Bool) {",
            to: "func sendDTMF(digits: String) {",
            in: try callManagerSource()
        )
        let holdBranch = try body(from: "private func suspendVideoForHold(callId: String) {", to: "private func actuateUnholdVideo() async {", in: fullBody)
        XCTAssertTrue(
            holdBranch.contains("await inFlight.settle()") || holdBranch.contains("await inFlight.settle()"),
            "handleHold's hold branch must await the in-flight iceRestartTask — a CallKit hold firing during an " +
            "ICE restart (WiFi↔cellular handoff) must not run two concurrent createOffer() calls."
        )
    }

    func test_handleHold_unholdBranch_awaitsIceRestartTask() throws {
        let fullBody = try body(
            from: "func handleHold(_ isOnHold: Bool) {",
            to: "func sendDTMF(digits: String) {",
            in: try callManagerSource()
        )
        let unholdBranch = try body(from: "private func restoreVideoAfterHold(callId: String) {", to: "func sendDTMF(digits: String) {", in: fullBody)
        XCTAssertTrue(
            unholdBranch.contains("await inFlight.settle()") || unholdBranch.contains("await inFlight.settle()"),
            "handleHold's unhold branch must await the in-flight iceRestartTask before renegotiating."
        )
    }

    func test_applySurvivalVideoSend_awaitsIceRestartTask() throws {
        let body = try body(
            from: "private func applySurvivalVideoSend(enabled: Bool) async -> Bool {",
            to: "private func actuateSurvivalVideoSend(enabled: Bool, callId: String) async -> Bool {",
            in: try callManagerSource()
        )
        XCTAssertTrue(
            body.contains("await inFlight.settle()") || body.contains("await inFlight.settle()"),
            "applySurvivalVideoSend must await the in-flight iceRestartTask before actuating a survival " +
            "downgrade/upgrade — a network-quality-triggered ICE restart can otherwise race it."
        )
    }

    func test_thermalCritical_awaitsIceRestartTask() throws {
        let body = try body(
            from: "nonisolated func thermalStateDidChange(to state: ProcessInfo.ThermalState) {",
            to: "} else if state == .serious {",
            in: try callManagerSource()
        )
        XCTAssertTrue(
            body.contains("await inFlight.settle()") || body.contains("await inFlight.settle()"),
            "Thermal-critical video downgrade must await the in-flight iceRestartTask, matching the other " +
            "three video-transition sites."
        )
    }

    /// Companion to the race fix above: unlike `toggleVideo`/`handleHold`, the
    /// thermal-critical task never rechecked `Task.isCancelled` after its
    /// `downgradeFromVideo()` await. If the user re-enables video while this task
    /// is in flight, `toggleVideo()` cancels it but it runs to completion anyway,
    /// sending a stale "video off" offer to the peer right after the newer task's
    /// "video on" offer — a real, avoidable renegotiation glitch and peer-visible
    /// flicker.
    func test_thermalCritical_rechecksCancellationAfterDowngrade() throws {
        let body = try body(
            from: "nonisolated func thermalStateDidChange(to state: ProcessInfo.ThermalState) {",
            to: "} else if state == .serious {",
            in: try callManagerSource()
        )
        guard let downgradeRange = body.range(of: "let needsRenegotiation = await call.webRTCService.downgradeFromVideo()") else {
            XCTFail("Expected downgradeFromVideo() call in thermal-critical handler")
            return
        }
        // The match ends right after the closing `)`, so the remainder starts with
        // the newline that terminates THIS line — drop it first, otherwise the
        // first "line" extracted below is always the empty string before it.
        let afterDowngrade = String(body[downgradeRange.upperBound...]).drop(while: { $0 == "\n" })
        let nextLine = afterDowngrade
            .split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: false)
            .first.map(String.init) ?? ""
        XCTAssertTrue(
            nextLine.contains("Task.isCancelled"),
            "The line right after downgradeFromVideo() in the thermal-critical handler must recheck " +
            "Task.isCancelled, mirroring toggleVideo/handleHold — otherwise a cancelled thermal downgrade " +
            "still emits a stale renegotiation offer after being superseded."
        )
    }

    // MARK: - handleSignalOffer must join the renegotiation-serialization chain

    /// Audit finding: `handleSignalOffer`'s `.connecting` (late-offer) and
    /// `.connected`/`.reconnecting` (mid-call renegotiation) branches called
    /// `webRTCService.createAnswer()` directly, unserialized against the
    /// `videoToggleTask`/`holdVideoTask`/`survivalVideoTask`/`iceRestartTask`
    /// family. `createOffer()` has no glare check against an in-flight
    /// `createAnswer()` (only `createAnswer()` checks `makingOffer`), so a
    /// peer-initiated renegotiation offer landing while a local hold/toggle/
    /// ICE-restart is mid-`createOffer()` could run both concurrently on the
    /// same `RTCPeerConnection` — a race the perfect-negotiation guard alone
    /// does not catch.
    func test_signalOfferAnswerTask_propertyExists() throws {
        let source = try callManagerSource()
        XCTAssertTrue(
            source.contains("var signalOfferAnswerTask: Task<Void, Never>?"),
            "CallManager must declare `signalOfferAnswerTask` to track handleSignalOffer's " +
            "in-flight createAnswer() so it can be chained with the other renegotiation tasks."
        )
    }

    private func handleSignalOfferBranch(from startMarker: String, to endMarker: String) throws -> String {
        let fnBody = try body(
            from: "func handleSignalOffer(callId: String, sdp: SessionDescription, generation: Int = 0) {",
            to: "// MARK: - Reliable call:join (incoming paths)",
            in: try callManagerSource()
        )
        guard let start = fnBody.range(of: startMarker) else {
            XCTFail("Marker not found in handleSignalOffer: \(startMarker)")
            throw XCTSkip()
        }
        let end = fnBody.range(of: endMarker, range: start.upperBound..<fnBody.endIndex)?.lowerBound ?? fnBody.endIndex
        return String(fnBody[start.lowerBound..<end])
    }

    func test_handleSignalOffer_connectingBranch_chainsOntoVideoTransitionFamily() throws {
        let branch = try handleSignalOfferBranch(from: "case .connecting:", to: "case .connected, .reconnecting:")
        for expected in [
            "await inFlight.settle()",
            "await inFlight.settle()",
            "await inFlight.settle()",
            "await inFlight.settle()",
        ] {
            XCTAssertTrue(
                branch.contains(expected),
                "handleSignalOffer's .connecting branch must \(expected) before calling createAnswer() — " +
                "otherwise a late-offer answer can race a concurrent local renegotiation."
            )
        }
        XCTAssertTrue(
            branch.contains("signalOfferAnswerTask = Task"),
            "handleSignalOffer's .connecting branch must track its createAnswer() Task in " +
            "signalOfferAnswerTask so later renegotiations can chain onto it."
        )
    }

    func test_handleSignalOffer_renegotiationBranch_chainsOntoVideoTransitionFamily() throws {
        let branch = try handleSignalOfferBranch(from: "case .connected, .reconnecting:", to: "default:")
        for expected in [
            "await inFlight.settle()",
            "await inFlight.settle()",
            "await inFlight.settle()",
            "await inFlight.settle()",
        ] {
            XCTAssertTrue(
                branch.contains(expected),
                "handleSignalOffer's mid-call renegotiation branch must \(expected) before calling " +
                "createAnswer() — createOffer() has no glare check against an in-flight answer."
            )
        }
        XCTAssertTrue(
            branch.contains("signalOfferAnswerTask = Task"),
            "handleSignalOffer's renegotiation branch must track its createAnswer() Task in " +
            "signalOfferAnswerTask so later renegotiations can chain onto it."
        )
    }

    // MARK: The video-transition family must await signalOfferAnswerTask

    func test_toggleVideo_awaitsSignalOfferAnswerTask() throws {
        let body = try body(
            from: "func toggleVideo() {",
            to: "func switchCamera() {",
            in: try callManagerSource()
        )
        XCTAssertTrue(
            body.contains("await inFlight.settle()"),
            "toggleVideo must await the in-flight signalOfferAnswerTask before calling createOffer() — " +
            "a peer-initiated renegotiation answer in flight must not race a manual toggle's offer."
        )
    }

    func test_handleHold_holdBranch_awaitsSignalOfferAnswerTask() throws {
        let fullBody = try body(
            from: "func handleHold(_ isOnHold: Bool) {",
            to: "func sendDTMF(digits: String) {",
            in: try callManagerSource()
        )
        let holdBranch = try body(from: "private func suspendVideoForHold(callId: String) {", to: "private func actuateUnholdVideo() async {", in: fullBody)
        XCTAssertTrue(
            holdBranch.contains("await inFlight.settle()"),
            "handleHold's hold branch must await the in-flight signalOfferAnswerTask."
        )
    }

    func test_handleHold_unholdBranch_awaitsSignalOfferAnswerTask() throws {
        let fullBody = try body(
            from: "func handleHold(_ isOnHold: Bool) {",
            to: "func sendDTMF(digits: String) {",
            in: try callManagerSource()
        )
        let unholdBranch = try body(from: "private func restoreVideoAfterHold(callId: String) {", to: "func sendDTMF(digits: String) {", in: fullBody)
        XCTAssertTrue(
            unholdBranch.contains("await inFlight.settle()"),
            "handleHold's unhold branch must await the in-flight signalOfferAnswerTask."
        )
    }

    func test_applySurvivalVideoSend_awaitsSignalOfferAnswerTask() throws {
        let body = try body(
            from: "private func applySurvivalVideoSend(enabled: Bool) async -> Bool {",
            to: "private func actuateSurvivalVideoSend(enabled: Bool, callId: String) async -> Bool {",
            in: try callManagerSource()
        )
        XCTAssertTrue(
            body.contains("await inFlight.settle()"),
            "applySurvivalVideoSend must await the in-flight signalOfferAnswerTask before actuating."
        )
    }

    func test_thermalCritical_awaitsSignalOfferAnswerTask() throws {
        let body = try body(
            from: "nonisolated func thermalStateDidChange(to state: ProcessInfo.ThermalState) {",
            to: "} else if state == .serious {",
            in: try callManagerSource()
        )
        XCTAssertTrue(
            body.contains("await inFlight.settle()"),
            "Thermal-critical video downgrade must await the in-flight signalOfferAnswerTask."
        )
    }

    func test_scheduleICERestart_awaitsSignalOfferAnswerTask() throws {
        let body = try body(
            from: "func scheduleICERestart(attempt: Int, backoffSeconds: Double) {",
            to: "func flushPendingIceCandidates() {",
            in: try callManagerSource()
        )
        XCTAssertTrue(
            body.contains("await inFlight.settle()"),
            "scheduleICERestart must await the in-flight signalOfferAnswerTask before calling " +
            "performICERestart() — a peer-initiated renegotiation answer can otherwise race it."
        )
    }

    func test_endCallInternal_cancelsSignalOfferAnswerTask() throws {
        let source = try callManagerSource()
        XCTAssertTrue(
            source.contains("signalOfferAnswerTask?.cancel()") && source.contains("signalOfferAnswerTask = nil"),
            "endCallInternal must cancel and nil signalOfferAnswerTask on teardown, matching the other " +
            "renegotiation tasks."
        )
    }

    // MARK: - answerCall/answerCallReady must join the renegotiation-serialization chain

    /// Audit finding: `answerCall()` and `answerCallReady()`'s buffered-offer
    /// branches called `webRTCService.createAnswer()` directly, unserialized
    /// against the `videoToggleTask`/`holdVideoTask`/`survivalVideoTask`/
    /// `iceRestartTask`/`signalOfferAnswerTask` family — the only two
    /// `createAnswer()` call sites left out of the chain that `handleSignalOffer`
    /// already joined. A CallKit hold firing on a ringing video call (e.g. a
    /// GSM call pre-empting it) starts `holdVideoTask` mutating the video
    /// transceiver; if the user answers before that settles, the untracked
    /// answer Task races it on the same `RTCPeerConnection`, which can bake a
    /// wrong transceiver direction into the SDP answer (one-way/silent video).
    func test_answerCall_bufferedOfferBranch_chainsOntoVideoTransitionFamily() throws {
        let branch = try body(from: "func answerCall() {", to: "private func scheduleSdpOfferTimeout(callId: String) {", in: try callManagerSource())
        for expected in [
            "await inFlight.settle()",
            "await inFlight.settle()",
            "await inFlight.settle()",
            "await inFlight.settle()",
            "await inFlight.settle()",
        ] {
            XCTAssertTrue(
                branch.contains(expected),
                "answerCall's buffered-offer branch must \(expected) before calling createAnswer() — " +
                "otherwise it can race a concurrent local renegotiation on the same RTCPeerConnection."
            )
        }
        XCTAssertTrue(
            branch.contains("signalOfferAnswerTask = Task"),
            "answerCall's buffered-offer branch must track its createAnswer() Task in " +
            "signalOfferAnswerTask so later renegotiations can chain onto it."
        )
    }

    func test_answerCallReady_bufferedOfferBranch_chainsOntoVideoTransitionFamily() throws {
        let branch = try body(from: "func answerCallReady() async {", to: "// MARK: - Reject Call", in: try callManagerSource())
        for expected in [
            "await inFlight.settle()",
            "await inFlight.settle()",
            "await inFlight.settle()",
            "await inFlight.settle()",
            "await inFlight.settle()",
        ] {
            XCTAssertTrue(
                branch.contains(expected),
                "answerCallReady's buffered-offer branch must \(expected) before calling createAnswer() — " +
                "otherwise it can race a concurrent local renegotiation on the same RTCPeerConnection."
            )
        }
        XCTAssertTrue(
            branch.contains("signalOfferAnswerTask = answerTask") && branch.contains("await answerTask.value"),
            "answerCallReady's buffered-offer branch must track its createAnswer() work in " +
            "signalOfferAnswerTask (so later renegotiations can chain onto it) and await it before returning."
        )
    }

    // MARK: - cameraSwitchTask joins the renegotiation-serialization chain (privacy race fix)

    /// Audit finding (Vague 65) — `switchCamera()`/`selectCamera(id:)` drive the SAME
    /// `RTCCameraVideoCapturer` as `toggleVideo`/`handleHold`/`applySurvivalVideoSend`/the
    /// thermal-critical downgrade via `stopCapture()`/`startCapture()`, but were never part
    /// of this chain. Concretely: a video-toggle tap immediately followed by a camera flip
    /// could let the flip's `startCapture()` finish AFTER a concurrent downgrade's
    /// `stopCapture()`, leaving the camera physically on (LED lit, streaming) while
    /// `isVideoEnabled == false` — a privacy regression, not just a UI desync. Fixed by
    /// adding `cameraSwitchTask` to the bidirectional chain: `switchCamera()`/
    /// `selectCamera(id:)` await the other five before actuating, and each of the ten
    /// existing task-creation sites now also awaits `cameraSwitchTask`.
    func test_cameraSwitchTask_propertyExists() throws {
        let source = try callManagerSource()
        XCTAssertTrue(
            source.contains("var cameraSwitchTask: Task<Void, Never>?"),
            "CallManager must declare `cameraSwitchTask` to track switchCamera()/selectCamera(id:) so " +
            "it can be chained with the other renegotiation/video-transition tasks."
        )
    }

    func test_switchCamera_chainsOntoVideoTransitionFamily() throws {
        let branch = try body(from: "func switchCamera() {", to: "func refreshAvailableCameras() {", in: try callManagerSource())
        for expected in [
            "await inFlight.settle()",
            "await inFlight.settle()",
            "await inFlight.settle()",
            "await inFlight.settle()",
            "await inFlight.settle()",
            "await inFlight.settle()",
        ] {
            XCTAssertTrue(
                branch.contains(expected),
                "switchCamera() must \(expected) before actuating the camera switch — otherwise a video " +
                "toggle/hold/survival/ICE-restart/renegotiation in flight can interleave stopCapture()/" +
                "startCapture() on the same RTCCameraVideoCapturer."
            )
        }
        XCTAssertTrue(
            branch.contains("cameraSwitchTask = Task"),
            "switchCamera() must track its work in cameraSwitchTask so later camera switches and other " +
            "video-transition tasks can chain onto it."
        )
        XCTAssertTrue(
            branch.contains("withCheckedContinuation"),
            "switchCamera() must bridge webRTCService.switchCamera(completion:) via a continuation so " +
            "cameraSwitchTask.value only resolves once the switch has actually completed, not merely once " +
            "it has been enqueued."
        )
    }

    func test_selectCamera_chainsOntoVideoTransitionFamily() throws {
        let branch = try body(from: "func selectCamera(id: String) {", to: "\n}\n\n/// Déclaré après le type", in: try callManagerSource())
        for expected in [
            "await inFlight.settle()",
            "await inFlight.settle()",
            "await inFlight.settle()",
            "await inFlight.settle()",
            "await inFlight.settle()",
            "await inFlight.settle()",
        ] {
            XCTAssertTrue(
                branch.contains(expected),
                "selectCamera(id:) must \(expected) before actuating the camera switch — same rationale " +
                "as switchCamera()."
            )
        }
        XCTAssertTrue(
            branch.contains("cameraSwitchTask = Task"),
            "selectCamera(id:) must track its work in cameraSwitchTask."
        )
    }

    func test_toggleVideo_awaitsCameraSwitchTask() throws {
        let body = try body(from: "func toggleVideo() {", to: "func switchCamera() {", in: try callManagerSource())
        XCTAssertTrue(
            body.contains("await inFlight.settle()"),
            "toggleVideo must await the in-flight cameraSwitchTask before calling upgradeToVideo()/" +
            "downgradeFromVideo() — both drive the same RTCCameraVideoCapturer as switchCamera()."
        )
    }

    func test_handleHold_holdBranch_awaitsCameraSwitchTask() throws {
        let fullBody = try body(from: "func handleHold(_ isOnHold: Bool) {", to: "func sendDTMF(digits: String) {", in: try callManagerSource())
        let holdBranch = try body(from: "private func suspendVideoForHold(callId: String) {", to: "private func actuateUnholdVideo() async {", in: fullBody)
        XCTAssertTrue(
            holdBranch.contains("await inFlight.settle()"),
            "handleHold's hold branch must await the in-flight cameraSwitchTask."
        )
    }

    func test_handleHold_unholdBranch_awaitsCameraSwitchTask() throws {
        let fullBody = try body(from: "func handleHold(_ isOnHold: Bool) {", to: "func sendDTMF(digits: String) {", in: try callManagerSource())
        let unholdBranch = try body(from: "private func restoreVideoAfterHold(callId: String) {", to: "func sendDTMF(digits: String) {", in: fullBody)
        XCTAssertTrue(
            unholdBranch.contains("await inFlight.settle()"),
            "handleHold's unhold branch must await the in-flight cameraSwitchTask."
        )
    }

    func test_applySurvivalVideoSend_awaitsCameraSwitchTask() throws {
        let body = try body(
            from: "private func applySurvivalVideoSend(enabled: Bool) async -> Bool {",
            to: "private func actuateSurvivalVideoSend(enabled: Bool, callId: String) async -> Bool {",
            in: try callManagerSource()
        )
        XCTAssertTrue(
            body.contains("await inFlight.settle()"),
            "applySurvivalVideoSend must await the in-flight cameraSwitchTask before actuating."
        )
    }

    func test_thermalCritical_awaitsCameraSwitchTask() throws {
        let body = try body(
            from: "nonisolated func thermalStateDidChange(to state: ProcessInfo.ThermalState) {",
            to: "} else if state == .serious {",
            in: try callManagerSource()
        )
        XCTAssertTrue(
            body.contains("await inFlight.settle()"),
            "Thermal-critical video downgrade must await the in-flight cameraSwitchTask — it is a 6th " +
            "site driving the same capturer, previously missed by an earlier audit's site enumeration."
        )
    }

    func test_scheduleICERestart_awaitsCameraSwitchTask() throws {
        let body = try body(
            from: "func scheduleICERestart(attempt: Int, backoffSeconds: Double) {",
            to: "func flushPendingIceCandidates() {",
            in: try callManagerSource()
        )
        XCTAssertTrue(
            body.contains("await inFlight.settle()"),
            "scheduleICERestart must await the in-flight cameraSwitchTask before calling performICERestart()."
        )
    }

    func test_handleSignalOffer_connectingBranch_awaitsCameraSwitchTask() throws {
        let branch = try handleSignalOfferBranch(from: "case .connecting:", to: "case .connected, .reconnecting:")
        XCTAssertTrue(
            branch.contains("await inFlight.settle()"),
            "handleSignalOffer's .connecting branch must await the in-flight cameraSwitchTask."
        )
    }

    func test_handleSignalOffer_renegotiationBranch_awaitsCameraSwitchTask() throws {
        let branch = try handleSignalOfferBranch(from: "case .connected, .reconnecting:", to: "default:")
        XCTAssertTrue(
            branch.contains("await inFlight.settle()"),
            "handleSignalOffer's mid-call renegotiation branch must await the in-flight cameraSwitchTask."
        )
    }

    func test_answerCall_bufferedOfferBranch_awaitsCameraSwitchTask() throws {
        let branch = try body(from: "func answerCall() {", to: "private func scheduleSdpOfferTimeout(callId: String) {", in: try callManagerSource())
        XCTAssertTrue(
            branch.contains("await inFlight.settle()"),
            "answerCall's buffered-offer branch must await the in-flight cameraSwitchTask before calling createAnswer()."
        )
    }

    func test_answerCallReady_bufferedOfferBranch_awaitsCameraSwitchTask() throws {
        let branch = try body(from: "func answerCallReady() async {", to: "// MARK: - Reject Call", in: try callManagerSource())
        XCTAssertTrue(
            branch.contains("await inFlight.settle()"),
            "answerCallReady's buffered-offer branch must await the in-flight cameraSwitchTask before calling createAnswer()."
        )
    }

    func test_endCallInternal_cancelsCameraSwitchTask() throws {
        let source = try callManagerSource()
        XCTAssertTrue(
            source.contains("cameraSwitchTask?.cancel()") && source.contains("cameraSwitchTask = nil"),
            "endCallInternal must cancel and nil cameraSwitchTask on teardown, matching the other " +
            "renegotiation/video-transition tasks."
        )
    }
}

