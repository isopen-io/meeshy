import XCTest
import MeeshySDK
@testable import Meeshy

// MARK: - Immediate TURN Request on STUN-Only Fallback (§armTurnCredentialsAfterConfigure)

/// Source-level guards verifying that when an incoming call's VoIP push/notification
/// payload carries no usable ICE servers (missing/malformed/all dropped by the
/// credential-length guard in `VoIPPushManager.parseIceServers`), CallManager requests
/// real per-user TURN credentials immediately instead of waiting for the periodic
/// scheduler — a STUN-only peer connection reliably fails to connect behind
/// symmetric/CGNAT (common on cellular carriers).
@MainActor
final class CallManagerArmTurnCredentialsAfterConfigureTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    private func functionBody(_ source: String, signature: String) -> String? {
        guard let start = source.range(of: signature) else { return nil }
        let end = source.range(of: "\n    private func ", range: start.upperBound..<source.endIndex)?.lowerBound
                ?? source.range(of: "\n    func ", range: start.upperBound..<source.endIndex)?.lowerBound
                ?? source.endIndex
        return String(source[start.lowerBound..<end])
    }

    func test_armTurnCredentialsAfterConfigure_requestsImmediately_whenNoIceServers() throws {
        let source = try callManagerSource()
        guard let body = functionBody(source, signature: "func armTurnCredentialsAfterConfigure(callId: String, iceServers: [IceServer]?)") else {
            XCTFail("armTurnCredentialsAfterConfigure not found in CallManager.swift"); return
        }
        guard let guardRange = body.range(of: "guard let iceServers, !iceServers.isEmpty else {") else {
            XCTFail("armTurnCredentialsAfterConfigure must guard on a nil-or-empty iceServers array"); return
        }
        let guardBody = String(body[guardRange.upperBound...])
        XCTAssertTrue(
            guardBody.contains("requestFreshTurnCredentials(callId: callId)"),
            "When the call has no usable ICE servers, armTurnCredentialsAfterConfigure must " +
            "request fresh TURN credentials immediately rather than waiting for the periodic " +
            "scheduler — a STUN-only connection reliably fails behind symmetric/CGNAT."
        )
    }

    func test_armTurnCredentialsAfterConfigure_schedulesPeriodicRefresh_whenIceServersPresent() throws {
        let source = try callManagerSource()
        guard let body = functionBody(source, signature: "func armTurnCredentialsAfterConfigure(callId: String, iceServers: [IceServer]?)") else {
            XCTFail("armTurnCredentialsAfterConfigure not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("scheduleTURNCredentialRefresh(ttl: QualityThresholds.turnDefaultCredentialTTLSeconds)"),
            "When the push already carries usable ICE servers, armTurnCredentialsAfterConfigure " +
            "must fall back to the periodic scheduler — no immediate re-request is needed."
        )
    }

    func test_incomingCallPaths_routeThroughArmTurnCredentialsAfterConfigure() throws {
        let source = try callManagerSource()
        // Both incoming-call entry points (VoIP push and socket/notification-only)
        // must decide via armTurnCredentialsAfterConfigure right after configuring
        // WebRTC — neither should call scheduleTURNCredentialRefresh directly, which
        // would always wait for the periodic cadence even with a STUN-only fallback.
        let signatures = [
            "func reportIncomingVoIPCall(callId: String, callerUserId: String, callerName: String, isVideo: Bool, iceServers: [IceServer]? = nil, conversationId: String? = nil)",
            "func handleIncomingCallNotification(callId: String, fromUserId: String, fromUsername: String, isVideo: Bool, iceServers: [IceServer]? = nil, conversationId: String? = nil)"
        ]
        for signature in signatures {
            guard let body = functionBody(source, signature: signature) else {
                XCTFail("\(signature) not found in CallManager.swift"); continue
            }
            XCTAssertTrue(
                body.contains("startRingingPipeline(callId: callId, isVideo: isVideo, iceServers: iceServers, source:"),
                "\(signature) must run the shared ringing pipeline after webRTCService.configure."
            )
        }
        guard let pipeline = functionBody(source, signature: "private func startRingingPipeline(") else {
            return XCTFail("startRingingPipeline not found in CallManager.swift")
        }
        XCTAssertTrue(
            pipeline.contains("armTurnCredentialsAfterConfigure(callId: callId, iceServers: iceServers)"),
            "the ringing pipeline must call armTurnCredentialsAfterConfigure first."
        )
    }
}

// MARK: - TURN Refresh Retry Watchdog (§requestFreshTurnCredentials)

/// Source-level guards verifying every `call:request-ice-servers` requester
/// routes through the shared watchdog helper, so a single dropped emit/reply
/// (the emit carries no ACK) can't silently kill TURN renewal for the rest of
/// a long call. Behavior of the retry bound itself is unit-tested in
/// `TurnRefreshRetryPolicyTests` (CallReconnectPolicyTests.swift).
@MainActor
final class CallManagerTURNRefreshWatchdogTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    private func functionBody(_ source: String, signature: String) -> String? {
        guard let start = source.range(of: signature) else { return nil }
        let end = source.range(of: "\n    private func ", range: start.upperBound..<source.endIndex)?.lowerBound
                ?? source.range(of: "\n    func ", range: start.upperBound..<source.endIndex)?.lowerBound
                ?? source.endIndex
        return String(source[start.lowerBound..<end])
    }

    func test_requestFreshTurnCredentials_existsAndArmsWatchdog() throws {
        let source = try callManagerSource()
        guard let body = functionBody(source, signature: "func requestFreshTurnCredentials(callId: String)") else {
            XCTFail("requestFreshTurnCredentials not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("MessageSocketManager.shared.emitRequestIceServers(callId: callId)"),
            "requestFreshTurnCredentials must emit call:request-ice-servers"
        )
        XCTAssertTrue(
            body.contains("armTurnRefreshWatchdog(callId: callId)"),
            "requestFreshTurnCredentials must arm the retry watchdog after every emit — " +
            "otherwise a dropped reply is never retried."
        )
    }

    func test_armTurnRefreshWatchdog_retriesViaPolicy() throws {
        let source = try callManagerSource()
        guard let body = functionBody(source, signature: "func armTurnRefreshWatchdog(callId: String)") else {
            XCTFail("armTurnRefreshWatchdog not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("CallReliabilityPolicy.turnRefreshShouldRetry"),
            "armTurnRefreshWatchdog must delegate the retry-bound decision to " +
            "CallReliabilityPolicy.turnRefreshShouldRetry (unit-tested in isolation)."
        )
        XCTAssertTrue(
            body.contains("self.requestFreshTurnCredentials(callId: callId)"),
            "armTurnRefreshWatchdog must retry by re-emitting via requestFreshTurnCredentials, " +
            "not a bare emitRequestIceServers call, so the retry itself is also watchdog-armed."
        )
        XCTAssertTrue(
            body.contains("self.scheduleTURNCredentialRefresh(ttl:"),
            "Once retries are exhausted, armTurnRefreshWatchdog must still re-arm the next " +
            "periodic refresh cycle instead of leaving the call with no refresh armed at all."
        )
    }

    func test_allRequestIceServersCallSites_routeThroughWatchdogHelper() throws {
        let source = try callManagerSource()
        // Every direct `emitRequestIceServers` call must live inside
        // `requestFreshTurnCredentials` itself — every other call site (the
        // periodic scheduler, socket-reconnect resync, reconnection-cycle
        // refresh) must call the wrapping helper instead of emitting directly,
        // so none of them can bypass the retry watchdog.
        let directEmitOccurrences = source.components(separatedBy: "MessageSocketManager.shared.emitRequestIceServers(callId:").count - 1
        XCTAssertEqual(
            directEmitOccurrences, 1,
            "MessageSocketManager.shared.emitRequestIceServers must be called from exactly one " +
            "place (requestFreshTurnCredentials) — every other TURN-refresh trigger must route " +
            "through requestFreshTurnCredentials(callId:) so it's covered by the retry watchdog."
        )
    }

    func test_scheduleTURNCredentialRefresh_resetsWatchdogState() throws {
        let source = try callManagerSource()
        guard let body = functionBody(source, signature: "func scheduleTURNCredentialRefresh(ttl: TimeInterval)") else {
            XCTFail("scheduleTURNCredentialRefresh body not found"); return
        }
        XCTAssertTrue(
            body.contains("turnRefreshWatchdogTask?.cancel()"),
            "scheduleTURNCredentialRefresh must cancel any in-flight watchdog before starting " +
            "a fresh cycle — otherwise a stale watchdog from the previous cycle can fire " +
            "against the new one's callId."
        )
        XCTAssertTrue(
            body.contains("turnRefreshRetryAttempt = 0"),
            "scheduleTURNCredentialRefresh must reset the retry counter for the new cycle."
        )
    }
}

// MARK: - Busy-Call Feedback (§startCall rejection)

/// Source-level guards verifying `startCall` tells the user when it rejects a
/// dial because another call is already active. Every entry point (conversation
/// header, call-summary "call back", conversation-list context menu,
/// CallStarter) previously called this in a fire-and-forget way — a tap that
/// visibly did nothing, indistinguishable from a dead button.
@MainActor
final class CallManagerBusyFeedbackTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    private func startCallBody(_ source: String) -> String? {
        guard let start = source.range(of: "func startCall(conversationId: String") else { return nil }
        let end = source.range(of: "\n    // MARK: - VoIP Push Incoming Call", range: start.upperBound..<source.endIndex)?.lowerBound
                ?? source.endIndex
        return String(source[start.lowerBound..<end])
    }

    func test_startCall_isDiscardableResultReturningBool() throws {
        let source = try callManagerSource()
        guard let declRange = source.range(of: "func startCall(conversationId: String") else {
            XCTFail("startCall not found in CallManager.swift"); return
        }
        let precedingDistance = min(80, source.distance(from: source.startIndex, to: declRange.lowerBound))
        let precedingStart = source.index(declRange.lowerBound, offsetBy: -precedingDistance)
        let precedingLines = source[precedingStart..<declRange.lowerBound]
        XCTAssertTrue(
            precedingLines.contains("@discardableResult"),
            "startCall must be @discardableResult — most call sites intentionally ignore " +
            "the return value and must not be forced to handle it."
        )
        let declLine = source[declRange.lowerBound...].prefix(while: { $0 != "\n" })
        XCTAssertTrue(
            declLine.contains("-> Bool"),
            "startCall must return Bool so CallStarter (and any future caller) can detect " +
            "a rejected dial instead of only ever seeing a fire-and-forget no-op."
        )
    }

    func test_startCall_busyGuard_surfacesToastAndReturnsFalse() throws {
        let source = try callManagerSource()
        guard let body = startCallBody(source) else {
            XCTFail("startCall body not found"); return
        }
        guard let guardRange = body.range(of: "guard call.callState == .idle else {") else {
            XCTFail("startCall busy guard not found"); return
        }
        let guardBlockEnd = body.range(of: "\n        }", range: guardRange.upperBound..<body.endIndex)?.upperBound ?? body.endIndex
        let guardBlock = String(body[guardRange.lowerBound..<guardBlockEnd])
        XCTAssertTrue(
            guardBlock.contains("FeedbackToastManager.shared.showError"),
            "The busy guard must surface a FeedbackToastManager error toast — per the " +
            "two-tier toast rule (apps/ios/CLAUDE.md), a local-action failure like this " +
            "goes through FeedbackToastManager, never NotificationToastManager."
        )
        XCTAssertTrue(
            guardBlock.contains("return false"),
            "The busy guard must return false so callers can detect the rejection."
        )
    }
}

// MARK: - Rejoin Active Call (crash/reconnect recovery, user-requested 2026-07-11)

/// Source-level guards for `rejoinActiveCall` — silently resuming a call the
/// server still considers active after this device's own `CallManager`
/// session was lost (app relaunch, crash). Not instantiable end-to-end in a
/// unit test host (real WebRTC/CallKit dependencies), same constraint as
/// `startCall`/`handleIncomingCallNotification` elsewhere in this file.
@MainActor
final class CallManagerRejoinActiveCallTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    /// Le corps de `rejoinActiveCall`, DÉPOUILLÉ DE SES COMMENTAIRES.
    ///
    /// Ces gardes cherchent des symboles (`CXStartCallAction`,
    /// `configureAudioSession()`, `callUsesCallKit = false`) — sur le texte
    /// brut, une simple PHRASE D'EXPLICATION qui nomme le symbole les trompe.
    /// C'est exactement ce qui est arrivé : le fix audio du 2026-08-14 a ajouté
    /// dans le corps un commentaire disant que la méthode ne fait « ni
    /// reportNewIncomingCall / CXStartCallAction » et que
    /// `configureAudioSession()` lit `callUsesCallKit` — ce commentaire a
    /// simultanément (a) fait croire à un CXStartCallAction dans le corps et
    /// (b) fourni une occurrence de `configureAudioSession()` AVANT la vraie
    /// affectation, inversant l'ordre asserté. Le correctif lui-même n'a jamais
    /// été en cause. Les gardes lisent donc du CODE, comme
    /// test_captionsCycleButton_actionIsAdvanceCaptionsMode ailleurs dans la
    /// suite.
    /// Le corps ÉQUILIBRÉ de la méthode. La borne était le `// MARK: - VoIP
    /// Push Incoming Call` qui la suivait dans `CallManager.swift` ; le
    /// découpage (e7d973b06f) a posé la méthode dans `CallManager+Outgoing.swift`
    /// et le MARK ailleurs, si bien que la fenêtre courait jusqu'à la fin de
    /// l'unité et prêtait à `rejoinActiveCall` les transactions CallKit des
    /// fichiers suivants.
    private func rejoinBody(_ source: String) -> String? {
        DeclarationBodyScanner.body(containing: "func rejoinActiveCall(callId: String", in: source)?
            .split(separator: "\n", omittingEmptySubsequences: false)
            .filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("//") }
            .joined(separator: "\n")
    }

    func test_rejoinActiveCall_isDiscardableResultReturningBool() throws {
        let source = try callManagerSource()
        guard let declRange = source.range(of: "func rejoinActiveCall(callId: String") else {
            XCTFail("rejoinActiveCall not found in CallManager.swift"); return
        }
        let precedingDistance = min(80, source.distance(from: source.startIndex, to: declRange.lowerBound))
        let precedingStart = source.index(declRange.lowerBound, offsetBy: -precedingDistance)
        let precedingLines = source[precedingStart..<declRange.lowerBound]
        XCTAssertTrue(
            precedingLines.contains("@discardableResult"),
            "rejoinActiveCall must be @discardableResult, matching startCall's convention."
        )
    }

    func test_rejoinActiveCall_guardsOnIdleState() throws {
        let source = try callManagerSource()
        guard let body = rejoinBody(source) else {
            XCTFail("rejoinActiveCall body not found"); return
        }
        XCTAssertTrue(
            body.contains("guard call.callState == .idle else {"),
            "rejoinActiveCall must only proceed from .idle — a device already in a call " +
            "(including one already rejoining) must not be knocked into a new negotiation."
        )
        XCTAssertTrue(
            body.contains("return false"),
            "rejoinActiveCall must return false when the idle guard rejects the call."
        )
    }

    func test_rejoinActiveCall_setsConnectingState_notRinging() throws {
        // The call was already accepted once (by this device or the peer)
        // before the session was lost — there's nothing left to ring/accept,
        // only media to resume. Going through .ringing would show the wrong
        // UI (incoming-call accept/reject) for a call already in progress.
        let source = try callManagerSource()
        guard let body = rejoinBody(source) else {
            XCTFail("rejoinActiveCall body not found"); return
        }
        XCTAssertTrue(
            body.contains("callState = .connecting"),
            "rejoinActiveCall must set callState directly to .connecting."
        )
        XCTAssertFalse(
            body.contains("callState = .ringing"),
            "rejoinActiveCall must never set .ringing — this isn't a new incoming call to accept."
        )
    }

    func test_rejoinActiveCall_neverTouchesCallKit() throws {
        // This isn't a new system-level call event (CallKit already knows
        // about this call from whenever it was originally answered) — no
        // reportNewIncomingCall/CXStartCallAction transaction.
        //
        // `rejoinBody` renvoie du CODE sans commentaires : la méthode
        // EXPLIQUE justement, en commentaire, qu'elle n'émet ni
        // reportNewIncomingCall ni CXStartCallAction — lu brut, ce texte
        // déclenchait ce garde contre le correctif qui l'a écrit.
        let source = try callManagerSource()
        guard let body = rejoinBody(source) else {
            XCTFail("rejoinActiveCall body not found"); return
        }
        XCTAssertFalse(
            body.contains("callProvider.report") || body.contains("CXStartCallAction") || body.contains("callController.request"),
            "rejoinActiveCall must not start any CallKit transaction."
        )
    }

    func test_rejoinActiveCall_reusesExistingJoinAndMediaPipeline() throws {
        let source = try callManagerSource()
        guard let body = rejoinBody(source) else {
            XCTFail("rejoinActiveCall body not found"); return
        }
        XCTAssertTrue(
            body.contains("joinCallRoomReliably(callId: callId)"),
            "rejoinActiveCall must reuse joinCallRoomReliably — the same ACK-aware call:join " +
            "path already used for incoming calls and VoIP cold starts."
        )
        XCTAssertTrue(
            body.contains("performLocalMediaStart(isVideo: isVideo, callId: callId)"),
            "rejoinActiveCall must reuse performLocalMediaStart to bring local media up."
        )
        XCTAssertTrue(
            body.contains("applyNegotiationRole()"),
            "rejoinActiveCall must call applyNegotiationRole() to reset the negotiation epoch."
        )
    }

    /// Audio-recovery regression (2026-08-14): `rejoinActiveCall` never sets
    /// any CallKit transaction (see `test_rejoinActiveCall_neverTouchesCallKit`
    /// above) but used to leave `callUsesCallKit` at its default `true` —
    /// `configureAudioSession()`/`transitionToConnected()` both gate
    /// self-activation on `!callUsesCallKit`, so with the stale `true` they
    /// deferred activation to CallKit's `provider:didActivate:`, which is
    /// never invoked for a rejoin. Every rejoined call started with dead
    /// audio (no mic, no speaker) until an unrelated ~2s stuck-muted fallback
    /// timer force-activated it. Must be set BEFORE configureAudioSession()
    /// runs in the same method.
    ///
    /// L'ordre est asserté sur du CODE (`rejoinBody` retire les
    /// commentaires) : le commentaire explicatif de ce même correctif nomme
    /// `configureAudioSession()` DIX LIGNES AVANT l'affectation qu'il
    /// documente, ce qui inversait l'ordre mesuré sur le texte brut.
    func test_rejoinActiveCall_setsCallUsesCallKitFalseBeforeConfiguringAudioSession() throws {
        let source = try callManagerSource()
        guard let body = rejoinBody(source) else {
            XCTFail("rejoinActiveCall body not found"); return
        }
        XCTAssertTrue(
            body.contains("callUsesCallKit = false"),
            "rejoinActiveCall must explicitly set callUsesCallKit = false — it never starts a " +
            "CallKit transaction, so audio self-activation must not be deferred to a " +
            "provider:didActivate: that will never fire."
        )
        guard
            let setterRange = body.range(of: "callUsesCallKit = false"),
            let configureRange = body.range(of: "configureAudioSession()")
        else {
            XCTFail("Expected both callUsesCallKit = false and configureAudioSession() in body"); return
        }
        XCTAssertTrue(
            setterRange.lowerBound < configureRange.lowerBound,
            "callUsesCallKit must be set to false BEFORE configureAudioSession() runs, or the " +
            "self-activation branch it gates would still read the stale value."
        )
    }
}

// MARK: - Socket Reconnect Media Re-Sync (§P1-30 / audit P1-30)

/// Source-level guards verifying that after a Socket.IO reconnect, the
/// socket reconnect handler re-syncs both video and audio state to the peer.
/// Without this, the peer's displayed media state diverges from reality for
/// the remainder of the call.
@MainActor
final class CallManagerSocketReconnectMediaResyncTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    private func reconnectHandlerBody(_ source: String) -> String? {
        guard let range = source.range(of: "socket.didReconnect") else { return nil }
        // Bound to the sink closure body
        let sliceStart = range.lowerBound
        let sliceEnd = source.range(of: ".store(in: &cancellables)", range: range.upperBound..<source.endIndex)?
            .upperBound ?? source.endIndex
        return String(source[sliceStart..<sliceEnd])
    }

    func test_socketReconnect_reEmitsCallJoin() throws {
        let source = try callManagerSource()
        guard let body = reconnectHandlerBody(source) else {
            XCTFail("socket.didReconnect handler not found in CallManager.swift"); return
        }
        // Le motif vise l'APPEL, pas un nom exact. La garde cherchait
        // `emitCallJoinWithAck(callId:` et rougissait depuis que la Vague 162
        // (`60f94f99e`) a renommé l'émetteur en `emitCallJoinWithAckDetailed`
        // pour distinguer « la salle a été rejointe » de « l'appel était déjà
        // terminé côté serveur ». La RÈGLE n'a jamais changé — le handler
        // réémet toujours `call:join` avec ACK avant tout événement de salle —
        // seul son encodage dans ce test était périmé.
        //
        // Le préfixe est ancré sur `await MessageSocketManager.shared.` et non
        // sur le nom nu : `callManagerSource()` rend la source BRUTE, sans
        // retirer les commentaires, et `emitCallJoinWithAck` apparaît dans
        // plusieurs doc-comments du fichier. Un préfixe nu se serait donc laissé
        // satisfaire par un commentaire, c'est-à-dire par rien.
        XCTAssertTrue(
            body.contains("await MessageSocketManager.shared.emitCallJoinWithAck"),
            "Socket reconnect handler must re-emit call:join so the gateway re-admits us " +
            "to the call room — without this, ICE candidates and call:ended are silently dropped."
        )
    }

    func test_socketReconnect_resyncsVideoState() throws {
        let source = try callManagerSource()
        guard let body = reconnectHandlerBody(source) else {
            XCTFail("socket.didReconnect handler not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("emitCallToggleVideo"),
            "Socket reconnect handler must re-sync video state via emitCallToggleVideo — " +
            "the gateway resets per-participant media when a socket disconnects."
        )
    }

    func test_socketReconnect_resyncsAudioState() throws {
        let source = try callManagerSource()
        guard let body = reconnectHandlerBody(source) else {
            XCTFail("socket.didReconnect handler not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("emitCallToggleAudio"),
            "Socket reconnect handler must re-sync audio mute state via emitCallToggleAudio — " +
            "the gateway defaults to mic-live after reconnect, so explicit re-sync is required."
        )
    }

    func test_socketReconnect_requestsFreshTURNCredentials() throws {
        let source = try callManagerSource()
        guard let body = reconnectHandlerBody(source) else {
            XCTFail("socket.didReconnect handler not found in CallManager.swift"); return
        }
        // Routed through requestFreshTurnCredentials (not a bare emitRequestIceServers)
        // so this refresh is also covered by the retry watchdog — see
        // CallManagerTURNRefreshWatchdogTests.test_allRequestIceServersCallSites_routeThroughWatchdogHelper.
        XCTAssertTrue(
            body.contains("requestFreshTurnCredentials"),
            "Socket reconnect handler must request fresh TURN credentials — " +
            "the socket may have been down long enough for credentials to near expiry."
        )
    }

    func test_socketReconnect_cancelsOldTURNRefreshTask_beforeRequesting() throws {
        let source = try callManagerSource()
        guard let body = reconnectHandlerBody(source) else {
            XCTFail("socket.didReconnect handler not found in CallManager.swift"); return
        }
        XCTAssertTrue(
            body.contains("turnCredentials.cancelPeriodicRefresh()"),
            "Socket reconnect must cancel the periodic TURN refresh task before requesting " +
            "fresh credentials — otherwise the old deadline fires in parallel causing duplicate requests."
        )
    }
}

