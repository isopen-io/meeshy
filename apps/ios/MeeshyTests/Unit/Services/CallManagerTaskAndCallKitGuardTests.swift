import XCTest
import MeeshySDK
@testable import Meeshy

// MARK: - Stale-callId Guards (Fix 9 & Fix 10)

/// Source-analysis guards verifying the `self.currentCallId == callId` invariant
/// is present in every async path that calls `createOffer()` and then
/// `emitCallOffer()`. These tests prevent regressions where a call that ends
/// *while* `createOffer()` suspends is wrongly told to `endCallInternal(.failed)`
/// or emits a stale SDP offer for a dead session.
@MainActor
final class CallManagerStaleCallIdGuardTests: XCTestCase {

    private func source() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    // MARK: Fix 9 — thermalStateDidChange renegotiation path

    func test_thermalStateDidChange_renegotiationBlock_hasStaleCallIdGuard() throws {
        // The thermal-critical branch calls `createOffer()` under `await`. Without a
        // post-await `self.currentCallId == callId` guard, the offer is emitted for a
        // call that may have ended during the SDP-creation suspension window.
        // The handler lives in `CallVideoSuspension` (`CallCollaborators/`, #11522).
        let src = try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallCollaborators/CallVideoSuspension.swift")

        guard let thermalRange = src.range(of: "nonisolated func thermalStateDidChange(to state: ProcessInfo.ThermalState) {") else {
            XCTFail("thermalStateDidChange not found in CallVideoSuspension.swift")
            return
        }
        // Bound to the thermal handler body — up to the closing brace of the
        // collaborator's class (`\n}\n`), the handler being its last member.
        let searchEnd = src.range(
            of: "\n}\n",
            range: thermalRange.upperBound..<src.endIndex
        )?.lowerBound ?? src.endIndex
        let thermalBody = String(src[thermalRange.lowerBound..<searchEnd])

        // Must see `let offer = await call.webRTCService.createOffer()` followed by
        // `, call.currentCallId == callId` (the post-await stale-callId guard).
        let hasCreateOffer = thermalBody.contains("await call.webRTCService.createOffer()")
        XCTAssertTrue(hasCreateOffer,
            "thermalStateDidChange must contain a createOffer() suspension point")

        // The guard must appear as part of the same `if let` chain: the condition
        // `, call.currentCallId == callId` must follow `let offer = await`.
        guard let createOfferIdx = thermalBody.range(of: "let offer = await call.webRTCService.createOffer()")?.lowerBound else {
            XCTFail("createOffer expression not found in thermalStateDidChange body")
            return
        }
        let afterOffer = String(thermalBody[createOfferIdx...])
        XCTAssertTrue(
            afterOffer.contains("call.currentCallId == callId"),
            "Fix 9 regression: thermalStateDidChange renegotiation block must guard " +
            "`call.currentCallId == callId` after `await createOffer()` to prevent " +
            "emitting a stale SDP offer for a call that ended during the suspension window."
        )
    }

    // MARK: Fix 10 — listenForParticipantJoined nil-offer path

    func test_listenForParticipantJoined_nilOffer_doesNotClobberCleanEnd() throws {
        // When `createOffer()` returns nil because the call ended while it was
        // suspended (peerConnection torn down → nil SDP), the old code called
        // `endCallInternal(.failed)` unconditionally, clobbering the clean end reason.
        // Fix 10: guard `self.currentCallId == callId` BEFORE calling endCallInternal
        // on the nil path.
        let src = try source()

        guard let joinRange = src.range(of: "func listenForParticipantJoined") else {
            XCTFail("listenForParticipantJoined not found in CallManager.swift")
            return
        }
        let searchEnd = src.range(
            of: "\n    private func ",
            range: joinRange.upperBound..<src.endIndex
        )?.lowerBound ?? src.endIndex
        let joinBody = String(src[joinRange.lowerBound..<searchEnd])

        // Find the `guard let offer = await …` nil path.
        guard let guardOfferRange = joinBody.range(of: "guard let offer = await self.webRTCService.createOffer()") else {
            XCTFail("nil-offer guard not found in listenForParticipantJoined Task body")
            return
        }
        // The code immediately following the guard's else branch must check the callId
        // before calling endCallInternal — i.e. another `currentCallId == callId` guard.
        let afterGuard = String(joinBody[guardOfferRange.lowerBound...])
        XCTAssertTrue(
            afterGuard.contains("self.currentCallId == callId"),
            "Fix 10 regression (nil-offer path): listenForParticipantJoined must check " +
            "`self.currentCallId == callId` before `endCallInternal(.failed(...))` so a " +
            "call that ended cleanly during createOffer() suspension is not re-ended with .failed."
        )
    }

    func test_listenForParticipantJoined_successOffer_hasStaleCallIdGuard() throws {
        // Even when createOffer() succeeds, the call may have ended during the
        // suspension. The success path must also guard `currentCallId == callId`
        // before emitting the offer (duplicate-callId + epoch pollution otherwise).
        let src = try source()

        guard let joinRange = src.range(of: "func listenForParticipantJoined") else {
            XCTFail("listenForParticipantJoined not found in CallManager.swift")
            return
        }
        let searchEnd = src.range(
            of: "\n    private func ",
            range: joinRange.upperBound..<src.endIndex
        )?.lowerBound ?? src.endIndex
        let joinBody = String(src[joinRange.lowerBound..<searchEnd])

        // The success path calls emitCallOffer. Immediately before it there must be
        // a guard that checks currentCallId == callId.
        guard let emitIdx = joinBody.range(of: "self.emitCallOffer(callId: callId, toUserId: toUserId")?.lowerBound else {
            XCTFail("emitCallOffer call not found in listenForParticipantJoined success path")
            return
        }
        // Look for the stale-callId guard between the end of the nil-offer guard block
        // and emitCallOffer.
        let beforeEmit = String(joinBody[joinBody.startIndex..<emitIdx])
        // There should be at least two occurrences of `currentCallId == callId` in the
        // Task body: one for the nil path, one for the success path.
        let guardOccurrences = beforeEmit.components(separatedBy: "self.currentCallId == callId").count - 1
        XCTAssertGreaterThanOrEqual(
            guardOccurrences, 2,
            "Fix 10 regression (success path): listenForParticipantJoined must guard " +
            "`self.currentCallId == callId` on BOTH the nil-offer path AND the success path, " +
            "before calling emitCallOffer."
        )
    }
}

// MARK: - ICE restart task serialization source guards

/// Guards that `attemptReconnection()` tracks its in-flight Task via
/// `iceRestartTask`, cancels any prior one before starting a new one, and
/// clears the property on teardown. Without this serialisation, two concurrent
/// calls (e.g. a watchdog firing during exponential-backoff sleep) would both
/// eventually send ICE restart SDP offers and corrupt the perfect-negotiation
/// state machine — both peers enter `makingOffer=true` simultaneously with no
/// polite-peer resolution path.
@MainActor
final class ICERestartTaskSerializationTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    /// CallManager must own an `iceRestartTask` property to track the in-flight
    /// ICE restart. Without a named property there is no way to cancel a prior
    /// restart before starting the next one.
    func test_callManager_declaresIceRestartTaskProperty() throws {
        let src = try callManagerSource()
        XCTAssertTrue(
            src.contains("var iceRestartTask: Task<Void, Never>?"),
            "CallManager must declare `var iceRestartTask: Task<Void, Never>?` to " +
            "track the in-flight ICE restart task. Without a named property, overlapping " +
            "calls to attemptReconnection() create two concurrent Tasks that both eventually " +
            "send restart offers and corrupt the perfect-negotiation state machine."
        )
    }

    /// Every (re-)arm of the ICE restart must cancel any previous task before
    /// starting a new one. A second reconnection trigger (e.g. the watchdog
    /// fires mid-backoff, or a coalesced NWPath edge re-arms the in-flight
    /// attempt) must kill the sleeping first attempt to prevent two concurrent
    /// offers. Since the trigger-arbitration refactor the single seam is
    /// `scheduleICERestart` — `attemptReconnection` delegates to it for both
    /// new cycles and coalesced re-arms.
    func test_attemptReconnection_cancelsExistingTaskBeforeStartingNew() throws {
        let src = try callManagerSource()
        guard let funcRange = src.range(of: "func scheduleICERestart(") else {
            XCTFail("scheduleICERestart() not found in CallManager.swift"); return
        }
        let bodyEnd = src.range(of: "\n    }", range: funcRange.upperBound..<src.endIndex)?.upperBound
            ?? src.endIndex
        let body = String(src[funcRange.lowerBound..<bodyEnd])
        XCTAssertTrue(
            body.contains("iceRestartTask?.cancel()"),
            "scheduleICERestart must cancel the previous iceRestartTask before creating a " +
            "new one — two concurrent Tasks sending restart offers corrupt perfect negotiation."
        )
        XCTAssertTrue(
            body.contains("iceRestartTask = Task"),
            "scheduleICERestart must assign the new Task to iceRestartTask so subsequent " +
            "calls can cancel it."
        )
        // attemptReconnection must route every arm through that single seam.
        XCTAssertTrue(
            src.contains("scheduleICERestart(attempt: call.reconnectAttempt"),
            "attemptReconnection must delegate to scheduleICERestart — a second, direct " +
            "iceRestartTask assignment would bypass the cancel-before-arm contract."
        )
    }

    /// `endCallInternal` must cancel and nil the ICE restart task as part of
    /// teardown so a mid-restart offer is not sent after the call has ended.
    func test_endCallInternal_cancelsAndNilsIceRestartTask() throws {
        let src = try callManagerSource()
        guard let funcRange = src.range(of: "func endCallInternal") else {
            XCTFail("endCallInternal not found in CallManager.swift"); return
        }
        let bodyEnd = src.range(of: "\n    // MARK:", range: funcRange.upperBound..<src.endIndex)?.lowerBound
            ?? src.endIndex
        let body = String(src[funcRange.lowerBound..<bodyEnd])
        XCTAssertTrue(
            body.contains("iceRestartTask?.cancel()"),
            "endCallInternal must cancel iceRestartTask to prevent a mid-restart offer from " +
            "being sent after the call has ended."
        )
        XCTAssertTrue(
            body.contains("iceRestartTask = nil"),
            "endCallInternal must nil iceRestartTask after cancelling to release the Task object."
        )
    }

    /// Audit 2026-07-02: `performICERestart()` can still be awaiting when the
    /// call ends (or a fresher reconnect cycle takes over). Its `nil` branch
    /// must re-check `Task.isCancelled`/`callState` — exactly like the
    /// success branch two lines below it — before calling
    /// `attemptReconnection(escalate:)`. Without that guard, a stale restart
    /// failure resurrects an already-ended call or clobbers a newer cycle's
    /// `.reconnecting` state.
    func test_scheduleICERestart_nilOfferBranch_guardsStaleAttemptBeforeEscalating() throws {
        let src = try callManagerSource()
        guard let funcRange = src.range(of: "func scheduleICERestart(") else {
            XCTFail("scheduleICERestart() not found in CallManager.swift"); return
        }
        let bodyEnd = src.range(of: "\n    }", range: funcRange.upperBound..<src.endIndex)?.upperBound
            ?? src.endIndex
        let body = String(src[funcRange.lowerBound..<bodyEnd])
        guard let nilBranchStart = body.range(of: "performICERestart() else {")?.upperBound,
              let nilBranchEnd = body.range(of: "attemptReconnection(escalate: true)")?.upperBound else {
            XCTFail("Expected the nil-offer branch calling attemptReconnection(escalate:) in scheduleICERestart"); return
        }
        let nilBranch = String(body[nilBranchStart..<nilBranchEnd])
        XCTAssertTrue(
            nilBranch.contains("Task.isCancelled") && nilBranch.contains("case .reconnecting"),
            "The nil-offer branch of scheduleICERestart must guard on Task.isCancelled and the " +
            "current .reconnecting(attempt:) generation before calling attemptReconnection(escalate:) " +
            "— otherwise a superseded/ended reconnect cycle can resurrect a dead call."
        )
    }
}

// MARK: - isCallActiveFlag thread-safety source guard

@MainActor
final class CallManagerIsCallActiveFlagSourceGuardTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    func test_isCallActiveFlag_isNotUnsafeNonisolated() throws {
        let src = try callManagerSource()
        XCTAssertFalse(
            src.contains("nonisolated(unsafe) static var isCallActiveFlag"),
            "isCallActiveFlag must NOT use nonisolated(unsafe) — it is read from non-MainActor threads " +
            "and requires a lock guard (OSAllocatedUnfairLock) to prevent a Swift 6 data race."
        )
    }

    func test_isCallActiveFlag_usesOSAllocatedUnfairLock() throws {
        let src = try callManagerSource()
        XCTAssertTrue(
            src.contains("OSAllocatedUnfairLock"),
            "isCallActiveFlag backing store must use OSAllocatedUnfairLock so concurrent " +
            "socket-thread reads are serialised against @MainActor writes."
        )
    }
}

// MARK: - CallKit delegate action-fulfillment timing source guards

@MainActor
final class CallKitActionFulfillmentSourceGuardTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    /// [Fix 2026-07-02] The answer action is HELD (`holdPendingAnswerAction`)
    /// and settled at `.connected` so the CallKit elapsed timer reflects the
    /// REAL connection, not the tap (user-reported "0:00 before the connection
    /// exists"). The settlement sites must exist: fulfill at connect, fail on
    /// pre-connect teardown, safety net inside holdPendingAnswerAction
    /// (QualityThresholds.pendingAnswerActionSafetyNetSeconds — kept strictly
    /// greater than sdpOfferTimeoutSeconds so it can never fire first).
    ///
    /// [Fix 2026-07-03] `CXProvider.setDelegate(_:queue: nil)` dispatches on
    /// CallKit's own private serial queue, NOT main — a `Thread.isMainThread`
    /// branch is always false in production and must never gate the hold.
    /// The hand-off must unconditionally hop to the MainActor via `Task`.
    func test_cxAnswerCallAction_heldUntilConnected() throws {
        let src = try callManagerSource()
        // Corps équilibré, pas `prefix(1600)` : `holdPendingAnswerAction`
        // vit à 2 778 caractères de l'accolade, derrière le préambule qui
        // explique les correctifs 2026-07-02 et 07-03.
        guard let bodyFragment = DeclarationBodyScanner.body(
            containing: "perform action: CXAnswerCallAction", in: src
        ) else {
            XCTFail("CXAnswerCallAction handler not found"); return
        }

        XCTAssertTrue(bodyFragment.contains("holdPendingAnswerAction(action)"),
            "CXAnswerCallAction: the action must be handed to the manager (holdPendingAnswerAction) " +
            "so the CallKit timer starts at the real connection, not at tap time.")
        XCTAssertTrue(bodyFragment.contains("Task { @MainActor"),
            "CXAnswerCallAction: the hand-off must unconditionally hop to the MainActor — the delegate " +
            "queue is CallKit's own private serial queue (setDelegate(_:queue: nil)), never main, so a " +
            "Thread.isMainThread branch would never engage the hold in production.")
        XCTAssertFalse(bodyFragment.contains("Thread.isMainThread"),
            "CXAnswerCallAction: must NOT branch on Thread.isMainThread — CallKit's nil-queue delegate " +
            "callback never runs on main, so that branch is always false and defeats the hold.")
        XCTAssertTrue(bodyFragment.contains("action.fulfill()"),
            "CXAnswerCallAction: the defensive fallback (nil manager) must still fulfill immediately " +
            "so the action can never be lost.")

        XCTAssertTrue(src.contains("settlePendingAnswerAction(fulfilled: true, reason: \"connected\")"),
            "transitionToConnected must fulfill the held answer action at the real connection.")
        XCTAssertTrue(src.contains("settlePendingAnswerAction(fulfilled: false, reason: \"teardown before connect\")"),
            "endCallInternal must fail the held answer action when the call dies before connecting.")
    }

    /// `CXEndCallAction.fulfill()` must appear BEFORE the `Task {` that calls
    /// `endCall()`. Moving it inside the Task means CallKit may time out the
    /// action before `endCall()` completes.
    func test_cxEndCallAction_fulfilledBeforeTask() throws {
        let src = try callManagerSource()
        guard let endRange = src.range(of: "perform action: CXEndCallAction") else {
            XCTFail("CXEndCallAction handler not found"); return
        }
        let bodyStart = src[endRange.upperBound...].firstIndex(of: "{") ?? src.endIndex
        let bodyFragment = String(src[bodyStart...].prefix(2500))

        let fulfillOffset = bodyFragment.range(of: "action.fulfill()")?.lowerBound
        let taskOffset = bodyFragment.range(of: "Task {")?.lowerBound
        XCTAssertNotNil(fulfillOffset, "action.fulfill() must exist in CXEndCallAction handler")
        XCTAssertNotNil(taskOffset, "Task { must exist in CXEndCallAction handler for async teardown")
        if let f = fulfillOffset, let t = taskOffset {
            XCTAssertTrue(f < t,
                "CXEndCallAction: action.fulfill() must appear BEFORE Task { — " +
                "settling inside the Task creates a CallKit timeout window if manager deallocs mid-flight.")
        }
    }
}

/// `reportIncomingVoIPCall`'s busy path reports a SECOND, distinct CXCallUpdate/UUID
/// via `reportNewIncomingCall` while a primary call is already active (`maximumCallGroups
/// = 2` exists to let CallKit accept it), then immediately retires it with
/// `reportCall(endedAt:)`. `activeCallUUID` only ever tracks the primary call. Every
/// CXProviderDelegate handler that mutates shared call state on the manager's behalf must
/// therefore validate `action.callUUID == activeCallUUID` before acting — otherwise a
/// system-originated action tagged with the phantom busy-call UUID (or any other stale
/// UUID CallKit still remembers) would be misapplied to the real, active call.
final class CallKitActionCallUUIDGuardTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    /// Corps ENTIER du handler, accolades équilibrées.
    ///
    /// Prenait auparavant `prefix(2000)` : une fenêtre devinée, que chaque
    /// commentaire ajouté au-dessus du code surveillé repoussait hors de
    /// portée. Le garde `callUUID` de `CXEndCallAction` s'est retrouvé à
    /// 2 399 caractères de l'accolade et la garde a viré au rouge alors que le
    /// code de production était juste. Le paramètre `length` a disparu : un
    /// corps équilibré n'a pas de longueur à deviner.
    private func handlerBody(_ src: String, marker: String) throws -> String {
        guard let body = DeclarationBodyScanner.body(containing: marker, in: src) else {
            XCTFail("\(marker) handler not found"); return ""
        }
        return body
    }

    func test_activeCallUUID_isVisibleToCallKitDelegateProxy() throws {
        let src = try callManagerSource()
        XCTAssertTrue(src.contains("\n    var activeCallUUID: UUID?"),
            "activeCallUUID must be readable by CallKitDelegateProxy — a separate type that lives " +
            "in `CallManager+CallKitProxy.swift` and reads it to validate actions; neither " +
            "`private` nor `fileprivate` would be visible across that file boundary.")
    }

    func test_cxEndCallAction_guardsOnActiveCallUUIDBeforeEndingCall() throws {
        let body = try handlerBody(try callManagerSource(), marker: "perform action: CXEndCallAction")
        let guardOffset = body.range(of: "action.callUUID == manager.activeCallUUID")?.lowerBound
        let endCallOffset = body.range(of: "manager.endCall()")?.lowerBound
        XCTAssertNotNil(guardOffset, "CXEndCallAction must guard on action.callUUID == manager.activeCallUUID")
        XCTAssertNotNil(endCallOffset, "CXEndCallAction must call manager.endCall()")
        if let g = guardOffset, let e = endCallOffset {
            XCTAssertTrue(g < e, "CXEndCallAction: the callUUID guard must run BEFORE endCall() is invoked.")
        }
    }

    func test_cxSetMutedCallAction_guardsOnActiveCallUUIDBeforeTogglingMute() throws {
        let body = try handlerBody(try callManagerSource(), marker: "perform action: CXSetMutedCallAction")
        let guardOffset = body.range(of: "action.callUUID == manager.activeCallUUID")?.lowerBound
        let toggleOffset = body.range(of: "toggleMute(reportToCallKit: false)")?.lowerBound
        XCTAssertNotNil(guardOffset, "CXSetMutedCallAction must guard on action.callUUID == manager.activeCallUUID")
        XCTAssertNotNil(toggleOffset, "CXSetMutedCallAction must call manager.toggleMute(reportToCallKit: false)")
        if let g = guardOffset, let t = toggleOffset {
            XCTAssertTrue(g < t, "CXSetMutedCallAction: the callUUID guard must run BEFORE toggleMute is invoked.")
        }
    }

    func test_cxSetHeldCallAction_guardsOnActiveCallUUIDBeforeHandlingHold() throws {
        let body = try handlerBody(try callManagerSource(), marker: "perform action: CXSetHeldCallAction")
        let guardOffset = body.range(of: "action.callUUID == manager.activeCallUUID")?.lowerBound
        let holdOffset = body.range(of: "manager.videoSuspension.handleHold(isOnHold)")?.lowerBound
        XCTAssertNotNil(guardOffset, "CXSetHeldCallAction must guard on action.callUUID == manager.activeCallUUID")
        XCTAssertNotNil(holdOffset, "CXSetHeldCallAction must call manager.handleHold(isOnHold)")
        if let g = guardOffset, let h = holdOffset {
            XCTAssertTrue(g < h, "CXSetHeldCallAction: the callUUID guard must run BEFORE handleHold is invoked.")
        }
    }

    func test_cxPlayDTMFCallAction_guardsOnActiveCallUUIDBeforeSendingDTMF() throws {
        let body = try handlerBody(try callManagerSource(), marker: "perform action: CXPlayDTMFCallAction")
        let guardOffset = body.range(of: "action.callUUID == manager.activeCallUUID")?.lowerBound
        let dtmfOffset = body.range(of: "manager.videoSuspension.sendDTMF(digits: digits)")?.lowerBound
        XCTAssertNotNil(guardOffset, "CXPlayDTMFCallAction must guard on action.callUUID == manager.activeCallUUID")
        XCTAssertNotNil(dtmfOffset, "CXPlayDTMFCallAction must call manager.sendDTMF(digits:)")
        if let g = guardOffset, let d = dtmfOffset {
            XCTAssertTrue(g < d, "CXPlayDTMFCallAction: the callUUID guard must run BEFORE sendDTMF is invoked.")
        }
    }

    /// `CXAnswerCallAction` was the one mutating CX*Action handler a1206ca3 left
    /// unguarded: `holdPendingAnswerAction` unconditionally supersedes-and-fails
    /// whatever answer action it currently holds, with no identity check of its own.
    /// A busy-path phantom/stale-UUID CXAnswerCallAction reaching this handler would
    /// therefore fail the REAL, active call's genuinely pending answer action instead
    /// of being declined itself — the most destructive of the five to leave unguarded.
    /// A longer `handlerBody` window is required here: this handler's pre-existing
    /// doc comment (the `[Fix 2026-07-02]`/`[Fix 2026-07-03]` history) plus the new
    /// guard's own comment push the guard past the other handlers' default 2000-char
    /// window.
    func test_cxAnswerCallAction_guardsOnActiveCallUUIDBeforeHoldingAnswerAction() throws {
        // `length: 3500` a disparu : c'était une fenêtre déjà élargie à la main
        // une première fois quand le handler avait grossi. Le corps équilibré
        // rend ce rattrapage inutile.
        let body = try handlerBody(try callManagerSource(), marker: "perform action: CXAnswerCallAction")
        let guardOffset = body.range(of: "action.callUUID == manager.activeCallUUID")?.lowerBound
        let holdOffset = body.range(of: "manager.holdPendingAnswerAction(action)")?.lowerBound
        XCTAssertNotNil(guardOffset, "CXAnswerCallAction must guard on action.callUUID == manager.activeCallUUID")
        XCTAssertNotNil(holdOffset, "CXAnswerCallAction must call manager.holdPendingAnswerAction(action)")
        if let g = guardOffset, let h = holdOffset {
            XCTAssertTrue(g < h, "CXAnswerCallAction: the callUUID guard must run BEFORE holdPendingAnswerAction is invoked.")
        }
        // On a mismatch, CallKit still requires the action to be settled — but as
        // `.fail()`, not `.fulfill()`: CallKit already knows this call ended
        // (reportCall(endedAt:) in the busy path), so completing it as "answered"
        // would be a lie, unlike the identity-matched success path which holds it
        // for a later fulfill in transitionToConnected.
        XCTAssertTrue(body.contains("action.fail()"),
            "CXAnswerCallAction must fail() the action on a callUUID mismatch — CallKit requires every " +
            "CX*Action to eventually be completed, and fulfilling would falsely claim the call was answered.")
    }
}

// MARK: - handleHold tracked task guard

@MainActor
final class HandleHoldTaskTrackingTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    func test_holdVideoTask_propertyExists() throws {
        let source = try callManagerSource()
        XCTAssertTrue(
            source.contains("var holdVideoTask: Task<Void, Never>?"),
            "handleHold must store its video tasks in holdVideoTask to allow cancellation on rapid hold→unhold"
        )
    }

    func test_handleHold_chainsOntoPreviousTask_insteadOfRelyingOnCancel() throws {
        // `Task.cancel()` is cooperative and `disableLocalVideo`/`enableLocalVideo`
        // never check `Task.isCancelled` mid-flight (they simply await
        // `stopCapture`/`startCapture`) — cancelling the previous holdVideoTask and
        // immediately firing a new one does NOT stop the in-flight camera/
        // transceiver mutation, so a rapid hold→unhold could run a cancelled
        // downgrade concurrently with a fresh upgrade. handleHold must instead
        // await the previous task's `.value` before starting its own, serializing
        // every hold transition — and must ALSO serialize with `toggleVideo` and
        // the network-survival controller (`applySurvivalVideoSend`), since all
        // three actuate the same camera/transceiver.
        let source = try callManagerSource()
        guard let funcRange = source.range(of: "func handleHold") else {
            XCTFail("handleHold not found"); return
        }
        let nextFunc = source.range(of: "\n    // MARK:", range: funcRange.upperBound..<source.endIndex)?.lowerBound
            ?? source.endIndex
        let body = String(source[funcRange.lowerBound..<nextFunc])

        let previousHoldCaptures = body.components(separatedBy: "let inFlight = call.videoTransitionsInFlight()").count - 1
        XCTAssertEqual(
            previousHoldCaptures, 2,
            "Both the hold and unhold branches must capture the in-flight holdVideoTask before replacing it"
        )
        let previousToggleCaptures = body.components(separatedBy: "let inFlight = call.videoTransitionsInFlight()").count - 1
        XCTAssertEqual(
            previousToggleCaptures, 2,
            "Both branches must also capture the in-flight videoToggleTask — a manual toggle racing " +
            "a hold transition actuates the same camera/transceiver."
        )
        let previousSurvivalCaptures = body.components(separatedBy: "let inFlight = call.videoTransitionsInFlight()").count - 1
        XCTAssertEqual(
            previousSurvivalCaptures, 2,
            "Both branches must also capture the in-flight survivalVideoTask — a network-survival " +
            "suspend/resume racing a hold transition actuates the same camera/transceiver."
        )

        let awaitedHold = body.components(separatedBy: "await inFlight.settle()").count - 1
        XCTAssertEqual(
            awaitedHold, 2,
            "Both branches must await the previous hold task's completion before mutating the camera/transceiver"
        )
        let awaitedToggle = body.components(separatedBy: "await inFlight.settle()").count - 1
        XCTAssertEqual(awaitedToggle, 2, "Both branches must await the previous toggle task's completion")
        let awaitedSurvival = body.components(separatedBy: "await inFlight.settle()").count - 1
        XCTAssertEqual(awaitedSurvival, 2, "Both branches must await the previous survival task's completion")

        guard let assignRange = body.range(of: "holdVideoTask = Task"),
              let awaitRange = body.range(of: "await inFlight.settle()", range: assignRange.upperBound..<body.endIndex),
              let downgradeRange = body.range(of: "webRTCService.downgradeFromVideo()", range: assignRange.upperBound..<body.endIndex) else {
            XCTFail("Expected holdVideoTask = Task, await inFlight.settle(), then downgradeFromVideo() in that order"); return
        }
        XCTAssertLessThan(
            awaitRange.lowerBound, downgradeRange.lowerBound,
            "The hold branch must await the previous task's completion BEFORE calling downgradeFromVideo()"
        )
    }

    func test_endCallInternal_cancelsHoldVideoTask() throws {
        let source = try callManagerSource()
        guard let funcRange = source.range(of: "func endCallInternal") else {
            XCTFail("endCallInternal not found"); return
        }
        let nextMark = source.range(of: "\n    // MARK:", range: funcRange.upperBound..<source.endIndex)?.lowerBound
                    ?? source.endIndex
        let body = String(source[funcRange.lowerBound..<nextMark])
        XCTAssertTrue(
            body.contains("holdVideoTask?.cancel()"),
            "endCallInternal must cancel holdVideoTask to avoid dangling video ops after call teardown"
        )
    }

    // MARK: - Unhold video-recovery error handling (audit finding)

    /// Regression guard: the unhold branch previously discarded
    /// `upgradeToVideo()`'s error via `try? … else { return }`, which — since
    /// `isVideoSuspendedByHold` is flipped to `false` before the task starts —
    /// left `isVideoEnabled == true` with no video track, no peer correction,
    /// and no user feedback on a camera-permission failure (e.g. permission
    /// revoked while the call was on hold). Must mirror the do/catch handling
    /// used by `toggleVideo()` and `actuateSurvivalVideoSend`.
    private func unholdBranchBody(_ source: String) throws -> String {
        guard let elseRange = source.range(of: "private func actuateUnholdVideo() async {") else {
            XCTFail("unhold actuation (`actuateUnholdVideo`) not found next to handleHold"); return ""
        }
        let end = source.range(of: "\n    // MARK: - DTMF Forwarding", range: elseRange.upperBound..<source.endIndex)?.lowerBound
                ?? source.endIndex
        return String(source[elseRange.lowerBound..<end])
    }

    func test_handleHold_unhold_doesNotSwallowUpgradeToVideoErrorViaTryQuestionMark() throws {
        let body = try unholdBranchBody(try callManagerSource())
        XCTAssertFalse(
            body.contains("try? await call.webRTCService.upgradeToVideo()"),
            "The unhold branch must not use `try?` to discard upgradeToVideo()'s error — " +
            "a camera-permission failure must not silently leave isVideoEnabled stuck at true."
        )
        XCTAssertTrue(
            body.contains("try await call.webRTCService.upgradeToVideo()"),
            "The unhold branch must call upgradeToVideo() inside a do/catch so errors are handled explicitly."
        )
    }

    func test_handleHold_unhold_catchesCameraPermissionDenied_andDisablesVideo() throws {
        let body = try unholdBranchBody(try callManagerSource())
        guard let catchRange = body.range(of: "catch WebRTCError.cameraPermissionDenied {") else {
            XCTFail("unhold branch must catch WebRTCError.cameraPermissionDenied"); return
        }
        let catchBody = String(body[catchRange.lowerBound...])
        XCTAssertTrue(
            catchBody.contains("call.isVideoEnabled = false"),
            "On camera-permission denial during unhold recovery, isVideoEnabled must be corrected to false " +
            "— otherwise the app believes video is active with no track and no way to recover."
        )
        XCTAssertTrue(
            catchBody.contains("MessageSocketManager.shared.emitCallToggleVideo(callId: callId, enabled: false)"),
            "On camera-permission denial during unhold recovery, the peer must be told video is off — " +
            "it was already optimistically told `enabled: true` when the unhold branch started."
        )
        XCTAssertTrue(
            catchBody.contains("FeedbackToastManager.shared.showError("),
            "On camera-permission denial during unhold recovery, the user must see a tappable error " +
            "so they can grant access via Settings — silence was the original bug."
        )
    }
}

// MARK: - VoIP Push Freshness (Bug D) source guards

@MainActor
final class VoIPFreshnessSourceGuardTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    private func freshnessBody(in source: String) -> String? {
        guard let range = source.range(of: "func checkVoIPCallFreshness") else { return nil }
        let nextFunc = source.range(of: "\n    private func ", range: range.upperBound..<source.endIndex)?.lowerBound
                    ?? source.range(of: "\n    func ", range: range.upperBound..<source.endIndex)?.lowerBound
                    ?? source.range(of: "\n    // MARK:", range: range.upperBound..<source.endIndex)?.lowerBound
                    ?? source.endIndex
        return String(source[range.lowerBound..<nextFunc])
    }

    func test_freshness_404_endsCallWithMissed() throws {
        let source = try callManagerSource()
        guard let body = freshnessBody(in: source) else {
            XCTFail("checkVoIPCallFreshness not found"); return
        }
        XCTAssertTrue(
            body.contains("statusCode == 404"),
            "Bug D: freshness check must handle 404 (call not found on server)"
        )
        guard let notFoundRange = body.range(of: "statusCode == 404") else { return }
        // 500-char window: the long [VOIP_FRESHNESS] warning log between the 404
        // branch and `endCallInternal(reason: .missed)` pushes `.missed` past the
        // original 300-char window. 500 still stops well before the terminal-status
        // block's own `.missed` (~600+ chars away), so the first 404 branch is matched.
        let segment = String(body[notFoundRange.lowerBound...].prefix(500))
        XCTAssertTrue(
            segment.contains("reason: .unanswered"),
            "Bug D: 404 path must report the phantom call as .unanswered to CX (not .failed)"
        )
        XCTAssertTrue(
            segment.contains("reason: .missed"),
            "Bug D: 404 path must end the call internally with .missed (not .failed)"
        )
    }

    func test_freshness_terminalStatuses_areComplete() throws {
        let source = try callManagerSource()
        guard let body = freshnessBody(in: source) else {
            XCTFail("checkVoIPCallFreshness not found"); return
        }
        XCTAssertTrue(body.contains("\"ended\""), "Bug D: 'ended' must be in the terminal status set")
        XCTAssertTrue(body.contains("\"missed\""), "Bug D: 'missed' must be in the terminal status set")
        XCTAssertTrue(body.contains("\"rejected\""), "Bug D: 'rejected' must be in the terminal status set")
        XCTAssertTrue(body.contains("\"failed\""), "Bug D: 'failed' must be in the terminal status set")
    }

    func test_freshness_opaque_response_assumesFresh() throws {
        let source = try callManagerSource()
        guard let body = freshnessBody(in: source) else {
            XCTFail("checkVoIPCallFreshness not found"); return
        }
        XCTAssertTrue(
            body.contains("assuming fresh"),
            "Bug D: opaque / non-200 response must be treated as fresh (fail-open) to avoid false phantom-call teardowns"
        )
    }

    func test_freshness_liveness_guard_before_endCall() throws {
        let source = try callManagerSource()
        guard let body = freshnessBody(in: source) else {
            XCTFail("checkVoIPCallFreshness not found"); return
        }
        XCTAssertTrue(
            body.contains("activeCallUUID == uuid"),
            "Bug D: freshness check must guard on activeCallUUID == uuid before ending call to avoid tearing down a new call"
        )
        guard let guardRange = body.range(of: "activeCallUUID == uuid"),
              let endRange = body.range(of: "endCallInternal(reason: .missed)") else { return }
        XCTAssertLessThan(
            guardRange.lowerBound,
            endRange.lowerBound,
            "Bug D: liveness guard must appear before endCallInternal(.missed)"
        )
    }

    func test_freshness_guardsOnRingingState_beforeEndingCall() throws {
        let source = try callManagerSource()
        guard let body = freshnessBody(in: source) else {
            XCTFail("checkVoIPCallFreshness not found"); return
        }
        // Regression: activeCallUUID alone is unchanged across ringing→connecting→
        // connected (only cleared in endCallInternal), so it cannot distinguish "user
        // hasn't answered yet" from "user just answered while this REST check — up to
        // voipFreshnessTimeoutSeconds — was still in flight". A stale/racy terminal
        // response must never tear down a call the user is actively connecting/on.
        let occurrences = body.components(separatedBy: "activeCallUUID == uuid, case .ringing = call.callState").count - 1
        XCTAssertEqual(
            occurrences, 2,
            "Bug D follow-up: BOTH the 404 branch and the terminal-status branch must guard " +
            "on `case .ringing = callState` in addition to activeCallUUID, or an answered call " +
            "racing a slow freshness check gets killed out from under the user"
        )
    }

    func test_freshness_uses_configuredTimeout() throws {
        let source = try callManagerSource()
        guard let body = freshnessBody(in: source) else {
            XCTFail("checkVoIPCallFreshness not found"); return
        }
        XCTAssertTrue(
            body.contains("voipFreshnessTimeoutSeconds"),
            "Bug D: freshness check must use QualityThresholds.voipFreshnessTimeoutSeconds (not a magic number)"
        )
    }

    func test_freshness_voipFreshnessTimeout_isReasonable() {
        XCTAssertGreaterThan(
            QualityThresholds.voipFreshnessTimeoutSeconds, 0,
            "voipFreshnessTimeoutSeconds must be positive"
        )
        XCTAssertLessThanOrEqual(
            QualityThresholds.voipFreshnessTimeoutSeconds, 10,
            "voipFreshnessTimeoutSeconds must be ≤10s — a slow freshness check delays the CallKit UI"
        )
    }

    func test_freshness_usesCertificatePinnedSession_notURLSessionShared() throws {
        // Every other network call in the app goes through APIClient.shared,
        // whose URLSession is built with CertificatePinningDelegate. This is
        // the one call in the whole call stack that carries the user's live
        // bearer token — it must not fall back to the plain, unpinned
        // URLSession.shared, or a MITM behind a device-trusted rogue CA can
        // harvest the token / spoof the terminal-status response.
        let source = try callManagerSource()
        guard let body = freshnessBody(in: source) else {
            XCTFail("checkVoIPCallFreshness not found"); return
        }
        XCTAssertFalse(
            body.contains("URLSession.shared"),
            "Security: VoIP freshness check must not use the unpinned URLSession.shared"
        )
        XCTAssertTrue(
            body.contains("APIClient.shared.urlSession"),
            "Security: VoIP freshness check must route through APIClient.shared's certificate-pinned session"
        )
    }
}

