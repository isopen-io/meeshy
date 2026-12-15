import XCTest
import MeeshySDK
@testable import Meeshy

@MainActor
final class CallManagerEarlyJoinTests: XCTestCase {
    /// Bug 2 — Caller stays ringing while callee shows "Connecting".
    ///
    /// Root cause: `emitCallJoin` used to be gated behind `await startLocalMedia(...)`,
    /// which on real devices can take 0.5-3s for video (camera startup). During
    /// that window, the gateway has no participant-joined event to broadcast, so
    /// the caller stays in `.ringing(true)` while the callee already shows
    /// `.connecting`. If `startLocalMedia` hangs or throws, the caller never
    /// progresses.
    ///
    /// Fix: emit `call:join` IMMEDIATELY after `configureAudioSession`, before
    /// the media-startup Task. Subsequent answer-creation paths await the
    /// `localMediaTask` to guarantee the audio/video transceivers exist before
    /// `createAnswer`.

    private func sourceText() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    private func body(of funcSignature: String, in source: String) -> String? {
        guard let funcRange = source.range(of: funcSignature) else { return nil }
        // Heuristic: bound the function body to the next `func ` (private or
        // not), or to the next MARK section. Good enough for guard-style tests.
        let upper = source.index(funcRange.upperBound, offsetBy: 0)
        let nextFunc = source.range(of: "\n    func ", range: upper..<source.endIndex)?.lowerBound
        let nextPrivate = source.range(of: "\n    private func ", range: upper..<source.endIndex)?.lowerBound
        let nextMark = source.range(of: "\n    // MARK:", range: upper..<source.endIndex)?.lowerBound
        let candidates = [nextFunc, nextPrivate, nextMark].compactMap { $0 }
        let blockEnd = candidates.min() ?? source.endIndex
        return String(source[funcRange.lowerBound..<blockEnd])
    }

    func test_handleIncomingCallNotification_emitsCallJoinBeforeStartLocalMedia() throws {
        let source = try sourceText()
        guard let caller = body(of: "func handleIncomingCallNotification", in: source),
              let body = body(of: "private func startRingingPipeline(", in: source) else {
            XCTFail("handleIncomingCallNotification or startRingingPipeline not found")
            return
        }
        XCTAssertTrue(caller.contains("startRingingPipeline(callId: callId, isVideo: isVideo, iceServers: iceServers, source:"),
                      "handleIncomingCallNotification must run the shared ringing pipeline")
        // [Fix 2026-07-02] the join is dispatched via joinCallRoomReliably
        // (connect-if-needed + ACK + retry) — it must be kicked off BEFORE the
        // media warmup.
        guard let emitJoinIdx = body.range(of: "joinCallRoomReliably(callId: callId)")?.lowerBound,
              let startMediaIdx = body.range(of: "performLocalMediaStart(isVideo:")?.lowerBound else {
            XCTFail("Expected joinCallRoomReliably and performLocalMediaStart call sites in handleIncomingCallNotification")
            return
        }
        XCTAssertLessThan(
            emitJoinIdx,
            startMediaIdx,
            "Bug 2 guard: joinCallRoomReliably MUST be dispatched before kicking off performLocalMediaStart " +
            "(which awaits startLocalMedia) in handleIncomingCallNotification, otherwise the caller stays in " +
            ".ringing(true) until the callee's camera/mic warmup completes."
        )
    }

    func test_reportIncomingVoIPCall_emitsCallJoinBeforeStartLocalMedia() throws {
        let source = try sourceText()
        guard let caller = body(of: "func reportIncomingVoIPCall", in: source),
              let body = body(of: "private func startRingingPipeline(", in: source) else {
            XCTFail("reportIncomingVoIPCall or startRingingPipeline not found")
            return
        }
        XCTAssertTrue(caller.contains("startRingingPipeline(callId: callId, isVideo: isVideo, iceServers: iceServers, source:"),
                      "reportIncomingVoIPCall must run the shared ringing pipeline")
        // [Fix 2026-07-02] the join is dispatched via joinCallRoomReliably
        // (connect-if-needed + ACK + retry) — it must be kicked off BEFORE the
        // media warmup.
        guard let emitJoinIdx = body.range(of: "joinCallRoomReliably(callId: callId)")?.lowerBound,
              let startMediaIdx = body.range(of: "performLocalMediaStart(isVideo:")?.lowerBound else {
            XCTFail("Expected joinCallRoomReliably and performLocalMediaStart call sites in reportIncomingVoIPCall")
            return
        }
        XCTAssertLessThan(
            emitJoinIdx,
            startMediaIdx,
            "Bug 2 guard: joinCallRoomReliably MUST be dispatched before kicking off performLocalMediaStart " +
            "(which awaits startLocalMedia) in reportIncomingVoIPCall — on a VoIP cold start it also forces " +
            "the socket connection that a bare emitCallJoin silently lost."
        )
    }

    func test_localMediaTask_isStored_inIncomingPaths() throws {
        let source = try sourceText()
        XCTAssertTrue(
            source.contains("var localMediaTask: Task<Void, Never>?"),
            "Bug 2 guard: CallManager must hold a `localMediaTask` reference so answer-creation paths can await it."
        )
        // Both incoming paths must assign to localMediaTask
        let incomingBody = body(of: "func handleIncomingCallNotification", in: source) ?? ""
        let voipBody = body(of: "func reportIncomingVoIPCall", in: source) ?? ""
        let pipelineBody = body(of: "private func startRingingPipeline(", in: source) ?? ""
        XCTAssertTrue(incomingBody.contains("source: .socket)"), "handleIncomingCallNotification must run the shared ringing pipeline.")
        XCTAssertTrue(voipBody.contains("source: .voipPush)"), "reportIncomingVoIPCall must run the shared ringing pipeline.")
        XCTAssertTrue(pipelineBody.contains("localMediaTask = Task"), "the ringing pipeline must store the local media Task in localMediaTask.")
    }

    /// The dedup ring in `VoIPPushManager` already recorded this callId as
    /// "seen" when the push arrived (before CallKit had a chance to report
    /// or refuse it). If `reportNewIncomingCall` genuinely fails, the call is
    /// torn down locally — without evicting the callId, a legitimate APNs
    /// retry within the dedup TTL would be silently phantom-acked as a
    /// duplicate instead of re-ringing the callee.
    func test_reportIncomingVoIPCall_evictsDedupRingEntry_onCallKitReportFailure() throws {
        let source = try sourceText()
        guard let body = body(of: "func reportIncomingVoIPCall", in: source) else {
            XCTFail("reportIncomingVoIPCall not found")
            return
        }
        guard let reportRange = body.range(of: "reportNewIncomingCall(with: uuid, update: update) { [weak call] error in") else {
            XCTFail("Expected the non-busy reportNewIncomingCall failure closure in reportIncomingVoIPCall")
            return
        }
        let closureBody = String(body[reportRange.upperBound...])
        XCTAssertTrue(
            closureBody.contains("VoIPPushManager.shared.clearDedup(callId: callId)"),
            "reportIncomingVoIPCall's CallKit-report-failure closure must evict the callId from the " +
            "dedup ring so a genuine APNs retry is not dropped as a duplicate."
        )
    }

    /// Mirrors `test_reportIncomingVoIPCall_evictsDedupRingEntry_onCallKitReportFailure`
    /// for the `guard callState == .idle else { ... }` busy branch a few lines
    /// above: a second VoIP push arriving mid-call is reported-then-immediately-
    /// ended, but the completion handler used to discard the error entirely
    /// (`{ _ in }`). If CallKit refuses that report (two call groups already
    /// used, restricted mode, a transient error), the dedup ring — already
    /// populated for this callId before this method ran — was never evicted,
    /// so a legitimate APNs retry within the TTL got silently phantom-acked
    /// instead of re-ringing the callee.
    func test_reportIncomingVoIPCall_evictsDedupRingEntry_onCallKitReportFailure_busyPath() throws {
        let source = try sourceText()
        guard let caller = body(of: "func reportIncomingVoIPCall", in: source),
              let body = body(of: "private func endSecondaryVoIPCallWhileBusy(", in: source) else {
            XCTFail("reportIncomingVoIPCall or endSecondaryVoIPCallWhileBusy not found")
            return
        }
        guard let busyGuardRange = caller.range(of: "guard call.callState == .idle else {"),
              caller[busyGuardRange.upperBound...].contains("endSecondaryVoIPCallWhileBusy(") else {
            XCTFail("Expected the busy-path guard in reportIncomingVoIPCall to end the secondary call")
            return
        }
        guard let reportRange = body.range(
            of: "reportNewIncomingCall(with: uuid, update: update) { error in"
        ) else {
            XCTFail("Expected the busy-path reportNewIncomingCall closure in reportIncomingVoIPCall")
            return
        }
        guard let endedAtRange = body.range(
            of: "reportCall(with: uuid, endedAt: Date(), reason: .unanswered)",
            range: reportRange.upperBound..<body.endIndex
        ) else {
            XCTFail("Expected reportCall(...endedAt: Date()...) after the busy-path report closure")
            return
        }
        let closureBody = String(body[reportRange.upperBound..<endedAtRange.lowerBound])
        XCTAssertTrue(
            closureBody.contains("VoIPPushManager.shared.clearDedup(callId: callId)"),
            "reportIncomingVoIPCall's BUSY-path CallKit-report-failure closure must also evict the callId " +
            "from the dedup ring — otherwise a genuine APNs retry while the user is on another call is " +
            "dropped as a duplicate, leaving the callee with zero call UI."
        )
    }

    /// Audit 2026-07-10 — when `reportNewIncomingCall` itself fails (two call
    /// groups already used, restricted mode, a transient CallKit error), the
    /// non-busy failure closure used to call `endCallInternal` directly, which
    /// never reports back to CallKit. Every OTHER failure path in this file
    /// routes through `failCall`, which reports `.failed` to CallKit before
    /// tearing down — omitting it here left a partially-registered system
    /// Recents entry that nothing ever explicitly ends.
    func test_reportIncomingVoIPCall_reportsFailureToCallKit_onCallKitReportFailure() throws {
        let source = try sourceText()
        guard let body = body(of: "func reportIncomingVoIPCall", in: source) else {
            XCTFail("reportIncomingVoIPCall not found")
            return
        }
        guard let reportRange = body.range(of: "reportNewIncomingCall(with: uuid, update: update) { [weak call] error in") else {
            XCTFail("Expected the non-busy reportNewIncomingCall failure closure in reportIncomingVoIPCall")
            return
        }
        let closureBody = String(body[reportRange.upperBound...])
        XCTAssertTrue(
            closureBody.contains("failCall("),
            "reportIncomingVoIPCall's CallKit-report-failure closure must route through failCall so the " +
            "failed report is also reflected back to CallKit (reportCall(...reason: .failed)), not just torn " +
            "down locally via endCallInternal."
        )
    }

    /// Mirrors `test_reportIncomingVoIPCall_reportsFailureToCallKit_onCallKitReportFailure`
    /// for the socket-originated incoming-call path — same bug, same fix.
    func test_handleIncomingCallNotification_reportsFailureToCallKit_onCallKitReportFailure() throws {
        let source = try sourceText()
        guard let body = body(of: "func handleIncomingCallNotification", in: source) else {
            XCTFail("handleIncomingCallNotification not found")
            return
        }
        guard let reportRange = body.range(of: "reportNewIncomingCall(with: uuid, update: update) { [weak call] error in") else {
            XCTFail("Expected the reportNewIncomingCall failure closure in handleIncomingCallNotification")
            return
        }
        let closureBody = String(body[reportRange.upperBound...])
        XCTAssertTrue(
            closureBody.contains("failCall("),
            "handleIncomingCallNotification's CallKit-report-failure closure must route through failCall so " +
            "the failed report is also reflected back to CallKit, not just torn down locally via endCallInternal."
        )
    }

    /// Vague 100 — `startCall`'s `callController.request` completion already
    /// captures `[weak self]` (the outer closure), but the nested
    /// `Task { @MainActor in ... }` it spawns on CallKit failure did NOT repeat
    /// the weak capture: an unstructured `Task` closure captures whatever it
    /// references independently of its enclosing closure's capture list, so
    /// omitting `[weak self]` there re-strongly-captures `self` for the task's
    /// lifetime — the exact convention `apps/ios/CLAUDE.md`'s "Common Retain
    /// Cycle Traps" section calls out for `DispatchQueue`/`Task` closures.
    func test_startCall_callKitFailureTask_capturesSelfWeakly() throws {
        let source = try sourceText()
        guard let caller = body(of: "func startCall(conversationId: String", in: source),
              let body = body(of: "private func requestCallKitStart(", in: source) else {
            XCTFail("startCall or requestCallKitStart not found")
            return
        }
        XCTAssertTrue(caller.contains("beginOutgoingRing(userId: userId,"), "startCall must ring through beginOutgoingRing")
        XCTAssertTrue(
            body.contains("Task { @MainActor [weak call] in call?.endCallInternal(reason: .failed(\"CallKit error\")) }"),
            "startCall's CXStartCallAction failure Task must capture [weak self], not just the outer " +
            "callController.request closure — an unstructured Task does not inherit its enclosing " +
            "closure's capture list."
        )
    }

    /// Mirrors `test_startCall_callKitFailureTask_capturesSelfWeakly` for the
    /// incoming-call `reportNewIncomingCall` failure Task in
    /// `handleIncomingCallNotification` — same bug, same fix.
    func test_handleIncomingCallNotification_callKitFailureTask_capturesSelfWeakly() throws {
        let source = try sourceText()
        guard let body = body(of: "func handleIncomingCallNotification", in: source) else {
            XCTFail("handleIncomingCallNotification not found")
            return
        }
        XCTAssertTrue(
            body.contains("Task { @MainActor [weak call] in call?.failCall(\"CallKit error\") }"),
            "handleIncomingCallNotification's reportNewIncomingCall failure Task must capture [weak self]."
        )
    }

    func test_answerCall_awaitsLocalMediaBeforeCreateAnswer() throws {
        let source = try sourceText()
        guard let caller = body(of: "func answerCall()", in: source),
              let body = body(of: "func answerBufferedOffer(", in: source) else {
            XCTFail("answerCall() or answerBufferedOffer not found")
            return
        }
        XCTAssertTrue(caller.contains("self.answerBufferedOffer(remoteOffer,"), "answerCall must answer through answerBufferedOffer")
        guard let awaitIdx = body.range(of: "await self.localMediaTask?.value")?.lowerBound,
              let createAnswerIdx = body.range(of: "webRTCService.createAnswer(from: remoteOffer)")?.lowerBound else {
            XCTFail("Expected `await self.localMediaTask?.value` and `createAnswer` in answerBufferedOffer")
            return
        }
        XCTAssertLessThan(
            awaitIdx,
            createAnswerIdx,
            "Bug 2 guard: answerCall must await localMediaTask before createAnswer to guarantee audio/video transceivers exist."
        )
    }

    func test_answerCallReady_awaitsLocalMediaBeforeCreateAnswer() throws {
        let source = try sourceText()
        guard let caller = body(of: "func answerCallReady()", in: source),
              let body = body(of: "func answerBufferedOffer(", in: source) else {
            XCTFail("answerCallReady() or answerBufferedOffer not found")
            return
        }
        XCTAssertTrue(caller.contains("self.answerBufferedOffer(remoteOffer,"), "answerCallReady must answer through answerBufferedOffer")
        guard let awaitIdx = body.range(of: "await self.localMediaTask?.value")?.lowerBound,
              let createAnswerIdx = body.range(of: "webRTCService.createAnswer(from: remoteOffer)")?.lowerBound else {
            XCTFail("Expected `await self.localMediaTask?.value` and `createAnswer` in answerBufferedOffer")
            return
        }
        XCTAssertLessThan(
            awaitIdx,
            createAnswerIdx,
            "Bug 2 guard: answerCallReady must await localMediaTask before createAnswer."
        )
    }

    func test_handleSignalOffer_connecting_awaitsLocalMediaBeforeCreateAnswer() throws {
        let source = try sourceText()
        guard let body = body(of: "func handleSignalOffer", in: source) else {
            XCTFail("handleSignalOffer not found")
            return
        }
        // The .connecting branch answers through answerBufferedOffer, which
        // awaits local media before createAnswer.
        guard let connectingIdx = body.range(of: "case .connecting:")?.lowerBound,
              let renegotiationIdx = body.range(of: "case .connected, .reconnecting:")?.lowerBound,
              body[connectingIdx..<renegotiationIdx].contains("self.answerBufferedOffer(sdp, callId: callId, userId: userId, path: .lateOffer)"),
              let helper = self.body(of: "func answerBufferedOffer(", in: source),
              let awaitIdx = helper.range(of: "await self.localMediaTask?.value")?.lowerBound,
              let createAnswerIdx = helper.range(of: "webRTCService.createAnswer(from: remoteOffer)")?.lowerBound else {
            XCTFail("Expected the `.connecting` branch of handleSignalOffer to answer through answerBufferedOffer (await + createAnswer)")
            return
        }
        XCTAssertLessThan(
            awaitIdx,
            createAnswerIdx,
            "Bug 2 guard: handleSignalOffer `.connecting` branch must await localMediaTask before createAnswer."
        )
    }

    func test_endCallInternal_cancelsLocalMediaTask() throws {
        let source = try sourceText()
        guard let body = body(of: "func endCallInternal", in: source) else {
            XCTFail("endCallInternal not found")
            return
        }
        XCTAssertTrue(
            body.contains("localMediaTask?.cancel()"),
            "Cleanup guard: endCallInternal must cancel localMediaTask to avoid leaking the in-flight startLocalMedia coroutine."
        )
    }

    func test_emitCallOffer_usesAtLeastOnceWithAck_notFireAndForget() throws {
        // §6.3 — the offer is the single most critical signal. It must be sent
        // through the ACK'd at-least-once path (emitOfferWithRetry), not the
        // fire-and-forget emitCallSignal that dropped it silently on churn.
        let source = try sourceText()
        guard let offerBody = body(of: "func emitCallOffer", in: source) else {
            XCTFail("emitCallOffer not found")
            return
        }
        XCTAssertTrue(
            offerBody.contains("sdpSignaler.emitOffer("),
            "emitCallOffer must delegate to the at-least-once retry path (§6.3)"
        )
        guard let retryBody = body(of: "func emitOfferWithRetry", in: source) else {
            XCTFail("emitOfferWithRetry not found")
            return
        }
        XCTAssertTrue(
            retryBody.contains("emitCallSignalWithAck"),
            "emitOfferWithRetry must use the ACK'd emit (§6.3)"
        )
        XCTAssertTrue(
            retryBody.contains("generation >= negotiationId"),
            "emitOfferWithRetry must stop when a newer negotiation supersedes the offer (epoch guard, §3.5)"
        )
    }
}

// MARK: - CallStats Reducer — packet-level (§5.7)

@MainActor
final class CallStatsPacketReducerTests: XCTestCase {
    private func codec(_ id: String, _ mime: String) -> CallStats.RawEntry {
        CallStats.RawEntry(id: id, type: "codec", mimeType: mime)
    }
    private func inbound(_ kind: String, packets: Int, codecId: String? = nil, lost: Int = 0, bytes: Int = 0) -> CallStats.RawEntry {
        CallStats.RawEntry(
            id: "in-\(kind)", type: "inbound-rtp", kind: kind, codecId: codecId,
            values: ["packetsReceived": Double(packets), "packetsLost": Double(lost), "bytesReceived": Double(bytes)]
        )
    }
    private func outbound(_ kind: String, packets: Int, bytes: Int = 0) -> CallStats.RawEntry {
        CallStats.RawEntry(
            id: "out-\(kind)", type: "outbound-rtp", kind: kind,
            values: ["packetsSent": Double(packets), "bytesSent": Double(bytes)]
        )
    }

    func test_reduce_splitsInboundByKind() {
        let stats = CallStats.reduce(entries: [
            inbound("audio", packets: 120),
            inbound("video", packets: 300)
        ])
        XCTAssertEqual(stats.inboundAudioPackets, 120)
        XCTAssertEqual(stats.inboundVideoPackets, 300)
        XCTAssertEqual(stats.inboundPacketsReceived, 420)
    }

    func test_reduce_audioOnly_videoPacketsZero() {
        let stats = CallStats.reduce(entries: [inbound("audio", packets: 50)])
        XCTAssertEqual(stats.inboundAudioPackets, 50)
        XCTAssertEqual(stats.inboundVideoPackets, 0)
    }

    func test_reduce_missingKind_countsAsAudio() {
        // inbound-rtp with no `kind` (older libwebrtc) defaults to audio.
        let stats = CallStats.reduce(entries: [
            CallStats.RawEntry(id: "x", type: "inbound-rtp", values: ["packetsReceived": 10])
        ])
        XCTAssertEqual(stats.inboundAudioPackets, 10)
    }

    func test_reduce_sumsOutboundPackets() {
        let stats = CallStats.reduce(entries: [
            outbound("audio", packets: 200, bytes: 1000),
            outbound("video", packets: 800, bytes: 50000)
        ])
        XCTAssertEqual(stats.outboundPacketsSent, 1000)
        XCTAssertEqual(stats.bandwidth, 51000)
    }

    func test_reduce_sumsInboundBytesReceived() {
        // bytesReceived (cumulative) is summed across all inbound-rtp streams —
        // paired with bandwidth (bytesSent) to report total data spent.
        let stats = CallStats.reduce(entries: [
            inbound("audio", packets: 200, bytes: 2000),
            inbound("video", packets: 800, bytes: 90000)
        ])
        XCTAssertEqual(stats.bytesReceived, 92000)
    }

    func test_connectionQualityLabel_collapsesCriticalIntoPoor() {
        XCTAssertEqual(CallManager.connectionQualityLabel(for: .excellent), "excellent")
        XCTAssertEqual(CallManager.connectionQualityLabel(for: .good), "good")
        XCTAssertEqual(CallManager.connectionQualityLabel(for: .fair), "fair")
        XCTAssertEqual(CallManager.connectionQualityLabel(for: .poor), "poor")
        XCTAssertEqual(CallManager.connectionQualityLabel(for: .critical), "poor")
    }

    func test_reduce_resolvesRealCodecName_notGraphReference() {
        // Bug j: codecId "COT01_111" must resolve to "opus", not the raw id.
        let stats = CallStats.reduce(entries: [
            codec("COT01_111", "audio/opus"),
            inbound("audio", packets: 40, codecId: "COT01_111")
        ])
        XCTAssertEqual(stats.codec, "opus")
    }

    func test_reduce_resolvesVideoCodec() {
        let stats = CallStats.reduce(entries: [
            codec("CIT01_96", "video/H264"),
            inbound("video", packets: 40, codecId: "CIT01_96")
        ])
        XCTAssertEqual(stats.codec, "H264")
    }

    func test_reduce_unknownCodecId_isNil() {
        let stats = CallStats.reduce(entries: [inbound("audio", packets: 40, codecId: "ghost")])
        XCTAssertNil(stats.codec)
    }

    func test_reduce_parsesRttFromCandidatePair() {
        let stats = CallStats.reduce(entries: [
            CallStats.RawEntry(id: "cp", type: "candidate-pair", values: ["currentRoundTripTime": 0.085])
        ])
        XCTAssertEqual(stats.roundTripTimeMs, 85, accuracy: 0.001)
    }

    func test_reduce_emptyReport_isZeroed() {
        let stats = CallStats.reduce(entries: [])
        XCTAssertEqual(stats.inboundPacketsReceived, 0)
        XCTAssertEqual(stats.outboundPacketsSent, 0)
        XCTAssertNil(stats.codec)
    }

    func test_reduce_parsesAvailableOutgoingBitrateFromCandidatePair() {
        let stats = CallStats.reduce(entries: [
            CallStats.RawEntry(id: "cp", type: "candidate-pair",
                               values: ["currentRoundTripTime": 0.050, "availableOutgoingBitrate": 1_500_000.0, "nominated": 1],
                               strings: ["state": "succeeded"])
        ])
        XCTAssertEqual(stats.availableOutgoingBitrateBps, 1_500_000)
    }

    func test_reduce_noAvailableOutgoingBitrate_returnsZero() {
        let stats = CallStats.reduce(entries: [
            CallStats.RawEntry(id: "cp", type: "candidate-pair",
                               values: ["currentRoundTripTime": 0.050])
        ])
        XCTAssertEqual(stats.availableOutgoingBitrateBps, 0)
    }

    func test_videoQualityLevel_fromBwe_excellent() {
        XCTAssertEqual(VideoQualityLevel.from(availableOutgoingBitrateBps: 2_000_000), .excellent)
    }

    func test_videoQualityLevel_fromBwe_good() {
        XCTAssertEqual(VideoQualityLevel.from(availableOutgoingBitrateBps: 1_200_000), .good)
    }

    func test_videoQualityLevel_fromBwe_fair() {
        XCTAssertEqual(VideoQualityLevel.from(availableOutgoingBitrateBps: 500_000), .fair)
    }

    func test_videoQualityLevel_fromBwe_poor() {
        XCTAssertEqual(VideoQualityLevel.from(availableOutgoingBitrateBps: 200_000), .poor)
    }

    func test_videoQualityLevel_fromBwe_critical() {
        XCTAssertEqual(VideoQualityLevel.from(availableOutgoingBitrateBps: 80_000), .critical)
    }
}

// MARK: - Call Reliability Policy — default-threshold behaviour (§5.8)

@MainActor
final class CallReliabilityPolicyDefaultsTests: XCTestCase {
    typealias Policy = CallReliabilityPolicy

    // --- Half-open self-heal ---

    func test_halfOpen_bidirectional_isHealthy() {
        let outcome = Policy.evaluateHalfOpen(inboundPackets: 50, outboundPackets: 50, secondsInConnected: 10)
        XCTAssertEqual(outcome, .healthy)
    }

    func test_halfOpen_withinGrace_waitsEvenWithZeroInbound() {
        // First second after handshake is legitimately packet-free.
        let outcome = Policy.evaluateHalfOpen(inboundPackets: 0, outboundPackets: 30, secondsInConnected: 1)
        XCTAssertEqual(outcome, .waiting)
    }

    func test_halfOpen_pastGrace_inboundZeroOutboundFlowing_heals() {
        let outcome = Policy.evaluateHalfOpen(inboundPackets: 0, outboundPackets: 30, secondsInConnected: 5)
        XCTAssertEqual(outcome, .healHalfOpen)
    }

    func test_halfOpen_pastGrace_noOutbound_waits() {
        // Both directions silent = mute / mic-off business condition, not a
        // transport fault. Do NOT trigger an ICE restart.
        let outcome = Policy.evaluateHalfOpen(inboundPackets: 0, outboundPackets: 0, secondsInConnected: 10)
        XCTAssertEqual(outcome, .waiting)
    }

    func test_halfOpen_inboundAboveThreshold_healthyRegardlessOfTime() {
        let outcome = Policy.evaluateHalfOpen(inboundPackets: 5, outboundPackets: 0, secondsInConnected: 0)
        XCTAssertEqual(outcome, .healthy)
    }

    // --- Connecting watchdog ---

    func test_connecting_early_waits() {
        let outcome = Policy.evaluateConnecting(secondsInConnecting: 3, didAttemptRestart: false)
        XCTAssertEqual(outcome, .waiting)
    }

    func test_connecting_pastRestartBudget_restartsOnce() {
        let outcome = Policy.evaluateConnecting(secondsInConnecting: 13, didAttemptRestart: false)
        XCTAssertEqual(outcome, .restartICE)
    }

    func test_connecting_afterRestartAttempted_waitsUntilFail() {
        let outcome = Policy.evaluateConnecting(secondsInConnecting: 13, didAttemptRestart: true)
        XCTAssertEqual(outcome, .waiting)
    }

    func test_connecting_pastFailBudget_fails() {
        let outcome = Policy.evaluateConnecting(secondsInConnecting: 26, didAttemptRestart: true)
        XCTAssertEqual(outcome, .fail)
    }

    func test_connecting_failBudgetWins_evenIfRestartNotAttempted() {
        let outcome = Policy.evaluateConnecting(secondsInConnecting: 30, didAttemptRestart: false)
        XCTAssertEqual(outcome, .fail)
    }

    // --- Reconnecting watchdog (stalled ICE-restart escalation) ---
    //
    // A reconnection attempt whose ICE restart silently stalls (offer sent, peer
    // never answers, no new PC-state callback, no network flap) would otherwise
    // hang in `.reconnecting` forever — nothing re-arms `attemptReconnection`, so
    // the 3-attempt cap is never reached. The watchdog escalates once an attempt
    // overruns its budget; the existing `maxReconnectAttempts` cap then bounds the
    // total reconnection window and fails the call.

    func test_reconnecting_withinBudget_waits() {
        let outcome = Policy.evaluateReconnecting(secondsInAttempt: 5, budgetSeconds: 10)
        XCTAssertEqual(outcome, .waiting)
    }

    func test_reconnecting_atBudget_retries() {
        let outcome = Policy.evaluateReconnecting(secondsInAttempt: 10, budgetSeconds: 10)
        XCTAssertEqual(outcome, .retry)
    }

    func test_reconnecting_pastBudget_retries() {
        let outcome = Policy.evaluateReconnecting(secondsInAttempt: 13, budgetSeconds: 10)
        XCTAssertEqual(outcome, .retry)
    }

    func test_reconnecting_usesDefaultBudgetFromThresholds() {
        let justUnder = QualityThresholds.reconnectAttemptBudgetSeconds - 0.1
        XCTAssertEqual(Policy.evaluateReconnecting(secondsInAttempt: justUnder), .waiting)
        XCTAssertEqual(
            Policy.evaluateReconnecting(secondsInAttempt: QualityThresholds.reconnectAttemptBudgetSeconds),
            .retry
        )
    }

    // --- Remote-end idempotence (call:ended dedup — native + REST broadcast, P1-B) ---

    func test_shouldProcessRemoteEnd_matchingCallIdOnConnected_returnsTrue() {
        XCTAssertTrue(Policy.shouldProcessRemoteEnd(
            currentCallId: "c1", incomingCallId: "c1", callState: .connected))
    }

    func test_shouldProcessRemoteEnd_duplicateWhileEnded_returnsFalse() {
        // Second `call:ended` (native hangup + REST end/leave broadcast) while
        // already terminal must be a no-op.
        XCTAssertFalse(Policy.shouldProcessRemoteEnd(
            currentCallId: "c1", incomingCallId: "c1", callState: .ended(reason: .remote)))
    }

    func test_shouldProcessRemoteEnd_differentCallId_returnsFalse() {
        // An event for another call must never tear down the current one.
        XCTAssertFalse(Policy.shouldProcessRemoteEnd(
            currentCallId: "c1", incomingCallId: "c2", callState: .connected))
    }

    func test_shouldProcessRemoteEnd_nilCurrentCallId_returnsFalse() {
        XCTAssertFalse(Policy.shouldProcessRemoteEnd(
            currentCallId: nil, incomingCallId: "c1", callState: .connected))
    }

    func test_shouldProcessRemoteEnd_duringRing_returnsTrue() {
        // A remote cancel during the ring must still be processed.
        XCTAssertTrue(Policy.shouldProcessRemoteEnd(
            currentCallId: "c1", incomingCallId: "c1", callState: .ringing(isOutgoing: true)))
    }
}

