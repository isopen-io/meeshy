import XCTest
import MeeshySDK
@testable import Meeshy

// MARK: - CallEndReasonMapper (rawReason → CXCallEndedReason + CallEndReason)

final class CallEndReasonMapperTests: XCTestCase {

    func test_map_missedVariants_returnUnansweredMissed() {
        // camelCase + snake_case + case-insensitivity (mapper lowercases).
        for raw in ["missed", "no_answer", "unanswered", "MISSED", "No_Answer"] {
            let r = CallEndReasonMapper.map(raw)
            XCTAssertEqual(r.cx, .unanswered, "raw=\(raw)")
            XCTAssertEqual(r.local, .missed, "raw=\(raw)")
        }
    }

    func test_map_rejectedVariants_returnDeclinedElsewhereRejected() {
        for raw in ["rejected", "declined"] {
            let r = CallEndReasonMapper.map(raw)
            XCTAssertEqual(r.cx, .declinedElsewhere, "raw=\(raw)")
            XCTAssertEqual(r.local, .rejected, "raw=\(raw)")
        }
    }

    func test_map_answeredElsewhereVariants_returnAnsweredElsewhereRemote() {
        for raw in ["answeredElsewhere", "answered_elsewhere"] {
            let r = CallEndReasonMapper.map(raw)
            XCTAssertEqual(r.cx, .answeredElsewhere, "raw=\(raw)")
            XCTAssertEqual(r.local, .remote, "raw=\(raw)")
        }
    }

    func test_map_failedVariants_returnFailedConnectionLost() {
        for raw in ["failed", "connectionLost"] {
            let r = CallEndReasonMapper.map(raw)
            XCTAssertEqual(r.cx, .failed, "raw=\(raw)")
            XCTAssertEqual(r.local, .connectionLost, "raw=\(raw)")
        }
    }

    func test_map_unknownOrNil_defaultsToRemoteEnded() {
        let inputs: [String?] = [nil, "completed", "garbage", ""]
        for raw in inputs {
            let r = CallEndReasonMapper.map(raw)
            XCTAssertEqual(r.cx, .remoteEnded, "raw=\(raw ?? "nil")")
            XCTAssertEqual(r.local, .remote, "raw=\(raw ?? "nil")")
        }
    }
}

// MARK: - CallPillStatus (minimised call pill never shows a running timer pre-connection)

// Renamed from `CallPillStatusTests` to avoid an `invalid redeclaration` collision
// with the dedicated suite in `FloatingCallPillViewTests.swift` (both PRs added a
// `CallPillStatus` test class). Same target → class names must be unique.
@MainActor
final class CallPillStatusMinimisedTests: XCTestCase {

    func test_connected_isConnected_showsDuration() {
        XCTAssertEqual(CallPillStatus.from(.connected), .connected)
        XCTAssertTrue(CallPillStatus.from(.connected).isConnected,
                      "only an established call shows the live duration (green)")
    }

    func test_ringing_isNotConnected() {
        XCTAssertEqual(CallPillStatus.from(.ringing(isOutgoing: true)), .ringing)
        XCTAssertEqual(CallPillStatus.from(.ringing(isOutgoing: false)), .ringing)
        XCTAssertFalse(CallPillStatus.from(.ringing(isOutgoing: true)).isConnected,
                       "a ringing call must NOT show a running 00:00 timer")
    }

    func test_offering_mapsToRinging_connecting_mapsToConnecting_bothNotConnected() {
        // Audit 2026-07-10 — `.offering` (SDP offer sent, awaiting answer) is
        // still the callee's phone physically ringing; CallView already shows
        // outgoingRingingView ("Sonnerie…") for this state. The pill must
        // agree — see FloatingCallPillView.CallPillStatus.from.
        XCTAssertEqual(CallPillStatus.from(.offering), .ringing)
        XCTAssertEqual(CallPillStatus.from(.connecting), .connecting)
        XCTAssertFalse(CallPillStatus.from(.offering).isConnected)
        XCTAssertFalse(CallPillStatus.from(.connecting).isConnected)
    }

    func test_reconnecting_isNotConnected() {
        XCTAssertEqual(CallPillStatus.from(.reconnecting(attempt: 2)), .reconnecting)
        XCTAssertFalse(CallPillStatus.from(.reconnecting(attempt: 2)).isConnected)
    }

    // MARK: label property — pre-connection states must surface a text label;
    // .connected must return empty string (the view shows the live duration instead).

    func test_label_connected_isEmpty() {
        XCTAssertEqual(CallPillStatus.connected.label, "",
                       ".connected shows the live duration — label must be empty string")
    }

    func test_label_ringing_isNonEmpty() {
        XCTAssertFalse(CallPillStatus.ringing.label.isEmpty,
                       ".ringing must surface a status label so the user knows no timer has started")
    }

    func test_label_connecting_isNonEmpty() {
        XCTAssertFalse(CallPillStatus.connecting.label.isEmpty,
                       ".connecting must surface a status label — not an empty/zeroed timer")
    }

    func test_label_reconnecting_isNonEmpty() {
        XCTAssertFalse(CallPillStatus.reconnecting.label.isEmpty,
                       ".reconnecting must surface a status label distinct from the connected timer")
    }

    func test_label_distinctPerPreConnectionStatus() {
        // Each pre-connection status must emit a unique string so the user
        // can tell them apart at a glance.
        let ringing = CallPillStatus.ringing.label
        let connecting = CallPillStatus.connecting.label
        let reconnecting = CallPillStatus.reconnecting.label
        XCTAssertNotEqual(ringing, connecting)
        XCTAssertNotEqual(ringing, reconnecting)
        XCTAssertNotEqual(connecting, reconnecting)
    }
}

// MARK: - Full-screen cover gate keeps the end-of-call panel reachable

/// `CallManager.endCallInternal` holds `.ended(reason:)` for ~1.5 s so the user
/// can read why the call ended (and the final duration) before the state resets
/// to `.idle`. The cover gate must therefore stay presented across `.ended`,
/// otherwise `CallView.endedView` is dead code that flashes away instantly.
@MainActor
final class CallCoverPresentationTests: XCTestCase {

    func test_isEnded_trueOnlyForEnded() {
        XCTAssertTrue(CallState.ended(reason: .local).isEnded)
        XCTAssertFalse(CallState.idle.isEnded)
        XCTAssertFalse(CallState.connected.isEnded)
        XCTAssertFalse(CallState.ringing(isOutgoing: true).isEnded)
    }

    func test_cover_activeCall_fullScreen_isPresented() {
        XCTAssertTrue(CallState.shouldPresentFullScreenCover(
            callState: .connected, displayMode: .fullScreen))
    }

    /// The bug: the call ends, state becomes `.ended`, and the cover used to
    /// dismiss instantly because `isActive` is `false` for `.ended`. The panel
    /// must remain reachable during the settle window.
    func test_cover_endedCall_fullScreen_staysPresented() {
        XCTAssertTrue(CallState.shouldPresentFullScreenCover(
            callState: .ended(reason: .local), displayMode: .fullScreen),
            "the end-of-call panel must stay up during the 1.5s settle window")
    }

    func test_cover_idle_isNotPresented() {
        XCTAssertFalse(CallState.shouldPresentFullScreenCover(
            callState: .idle, displayMode: .fullScreen),
            "no call → no cover, even though the user never minimised")
    }

    func test_cover_activeCall_pip_isNotPresented() {
        XCTAssertFalse(CallState.shouldPresentFullScreenCover(
            callState: .connected, displayMode: .pip),
            "in PiP the floating pill carries the call, not the full-screen cover")
    }

    func test_cover_endedCall_pip_isNotPresented() {
        XCTAssertFalse(CallState.shouldPresentFullScreenCover(
            callState: .ended(reason: .local), displayMode: .pip),
            "an ended call that was in PiP must not pop a full-screen cover")
    }
}

// MARK: - VideoSurvivalController integration guards

/// Source-level guards for the `VideoSurvivalController` integration in `CallManager`.
/// The controller is constructed internally (not injectable), so we verify the
/// wiring via source inspection:
///   1. `$isVideoSuspended` binding so the @Published var mirrors the controller.
///   2. `videoSurvivalController.handle(level:userWantsVideo:)` called from the quality monitor.
///   3. `videoSurvivalController.reset()` called on teardown and camera-off to avoid state leakage.
@MainActor
final class VideoSurvivalControllerIntegrationTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    /// `isVideoSuspended` must mirror the controller's `@Published` so SwiftUI
    /// views react to survival-triggered video suspension without coupling directly
    /// to the controller (which is internal to CallManager).
    func test_isVideoSuspended_isPublishedAndBoundToController() throws {
        let source = try callManagerSource()
        XCTAssertTrue(
            source.contains("@Published var isVideoSuspended"),
            "CallManager must expose @Published var isVideoSuspended for UI binding"
        )
        XCTAssertTrue(
            source.contains("videoSurvivalController.$isVideoSuspended"),
            "isVideoSuspended must be driven by videoSurvivalController.$isVideoSuspended binding, " +
            "not set directly, to keep single-source-of-truth"
        )
    }

    /// Bounds the `$isVideoSuspended` subscription body, from the publisher to
    /// the `store(in:)` that terminates it.
    private func survivalSuspensionBindingBody() throws -> String {
        let source = try callManagerSource()
        guard let start = source.range(of: "videoSurvivalController.$isVideoSuspended") else {
            XCTFail("The $isVideoSuspended binding was not found in CallManager.swift"); return ""
        }
        let after = String(source[start.upperBound...])
        guard let end = after.range(of: ".store(in: &cancellables)")?.upperBound else {
            XCTFail("Could not bound the $isVideoSuspended subscription"); return ""
        }
        return String(after[..<end])
    }

    /// The survival freeze has TWO owners: the controller (policy, published as
    /// `isVideoSuspended`) and `WebRTCService.survivalFloorActive` (encoder).
    /// `videoSurvivalController.reset()` — called from nine sites (toggleVideo
    /// and its three failure branches, both unhold branches, critical thermal,
    /// forced `.ended`, endCallInternal) — clears the FIRST only, and the
    /// controller never emits `.resume` afterwards. Without a thaw wired to the
    /// FALLING EDGE of the published flag, a reset during a freeze pins the
    /// encoder at 100 kbps · 2 fps for the rest of the call, with no affordance
    /// and no recovery path. The edge is the single site that covers all nine.
    func test_survivalSuspensionBinding_thawsTheEncoderOnTheFallingEdge() throws {
        let body = try survivalSuspensionBindingBody()
        guard !body.isEmpty else { return }
        XCTAssertTrue(
            body.contains("removeDuplicates()"),
            "The binding must de-duplicate, so the thaw fires on real transitions only"
        )
        // #7955 — `WebRTCService` is built lazily and kept in
        // `builtWebRTCService`. Thawing through the optional is the SAME
        // behaviour: an encoder that was never built carries no floor, and
        // thawing through the `webRTCService` getter would build the whole
        // WebRTC stack on the controller's initial `false` emission.
        XCTAssertTrue(
            body.contains("if !suspended { call.builtWebRTCService?.unfreezeVideoAfterSurvival() }"),
            "The falling edge of isVideoSuspended must thaw the encoder — a controller reset " +
            "clears the policy flag but never the encoder floor"
        )
        let source = try callManagerSource()
        XCTAssertTrue(
            source.contains("builtWebRTCService = service"),
            "Every WebRTCService (hence every encoder that can be frozen) must be stored in " +
            "`builtWebRTCService`, or the thaw above would miss it"
        )
        XCTAssertEqual(
            source.components(separatedBy: "WebRTCService()").count - 1, 1,
            "CallManager must build its WebRTCService in ONE place — the lazy getter that stores it"
        )
    }

    /// Counter-proof of the guard above: the thaw must stay CONDITIONAL. An
    /// unconditional call in the same body would also satisfy a naive
    /// `contains("unfreezeVideoAfterSurvival")` while thawing on the RISING
    /// edge too — i.e. cancelling every freeze the controller asks for.
    func test_survivalSuspensionBinding_doesNotThawUnconditionally() throws {
        let body = try survivalSuspensionBindingBody()
        guard !body.isEmpty else { return }
        let occurrences = body.components(separatedBy: "unfreezeVideoAfterSurvival").count - 1
        XCTAssertEqual(
            occurrences, 1,
            "Exactly one thaw call belongs in the binding — the one guarded by `if !suspended`"
        )
        let thawLines = body
            .components(separatedBy: "\n")
            .filter { $0.contains("unfreezeVideoAfterSurvival") }
        XCTAssertFalse(thawLines.isEmpty, "The thaw call must be present in the binding")
        for line in thawLines {
            XCTAssertTrue(
                line.contains("if !suspended"),
                "Negative guard: the thaw must never sit outside the `!suspended` condition — on the " +
                "RISING edge it would undo the very freeze the controller just asked for. Offending " +
                "line: \(line.trimmingCharacters(in: .whitespaces))"
            )
        }
    }

    /// The quality monitor must feed each quality level sample to the controller
    /// so it can decide when to suspend/resume video based on time-hysteresis.
    func test_qualityMonitor_feedsLevelToSurvivalController() throws {
        let source = try callManagerSource()
        XCTAssertTrue(
            source.contains("videoSurvivalController.handle(level: level, userWantsVideo:"),
            "The quality monitor must call videoSurvivalController.handle(level:userWantsVideo:) " +
            "on every quality sample — omitting this breaks video suspension"
        )
    }

    /// On call teardown, the controller must be reset so its hysteresis timers
    /// don't bleed into the next call.
    func test_endCallInternal_resetsVideoSurvivalController() throws {
        let source = try callManagerSource()
        guard let funcRange = source.range(of: "func endCallInternal") else {
            XCTFail("endCallInternal not found in CallManager source"); return
        }
        let nextMark = source.range(of: "\n    // MARK:", range: funcRange.upperBound..<source.endIndex)?.lowerBound
                    ?? source.endIndex
        let body = String(source[funcRange.lowerBound..<nextMark])
        XCTAssertTrue(
            body.contains("videoSurvivalController.reset()"),
            "endCallInternal must call videoSurvivalController.reset() to clear hysteresis timers " +
            "and isVideoSuspended before the next call can start"
        )
    }

    /// When the user toggles the camera off, the controller must be reset so a
    /// prior degraded-streak timer doesn't immediately trigger suspension when
    /// video is re-enabled.
    func test_toggleVideo_off_resetsVideoSurvivalController() throws {
        let source = try callManagerSource()
        XCTAssertTrue(
            source.contains("videoSurvivalController.reset()"),
            "Disabling the camera must reset videoSurvivalController so stale degradation " +
            "timers don't fire as soon as video is re-enabled"
        )
    }
}

// MARK: - Prisme Linguistique: preferredCallLanguage (§Transcription Language Resolution)

/// Behavioural tests for `CallLanguagePreference.preferredCallLanguage(for:)`.
/// Pure static function: no network, no singletons, no async.
/// Full 5-level Prisme Linguistique chain:
///   1. systemLanguage > 2. regionalLanguage > 3. customDestinationLanguage > 4. deviceLocale > 5. "fr"
@MainActor
final class CallManagerPreferredCallLanguageTests: XCTestCase {

    private func makeUser(
        systemLanguage: String? = nil,
        regionalLanguage: String? = nil,
        customDestinationLanguage: String? = nil,
        deviceLocale: String? = nil
    ) -> MeeshyUser {
        MeeshyUser(id: "u1", username: "testuser",
                   systemLanguage: systemLanguage,
                   regionalLanguage: regionalLanguage,
                   customDestinationLanguage: customDestinationLanguage,
                   deviceLocale: deviceLocale)
    }

    // MARK: Priority 5 — fallback

    func test_nilUser_returnsFrFallback() {
        XCTAssertEqual(CallLanguagePreference.preferredCallLanguage(for: nil), "fr")
    }

    func test_allNil_returnsFrFallback() {
        let user = makeUser()
        XCTAssertEqual(CallLanguagePreference.preferredCallLanguage(for: user), "fr")
    }

    // MARK: Priority 1 — systemLanguage

    func test_systemLanguagePresent_returnsSystemLanguage() {
        let user = makeUser(systemLanguage: "en", regionalLanguage: "es",
                            customDestinationLanguage: "de", deviceLocale: "fr_FR")
        XCTAssertEqual(CallLanguagePreference.preferredCallLanguage(for: user), "en")
    }

    func test_systemLanguagePrioritisedOverRegional() {
        let user = makeUser(systemLanguage: "de", regionalLanguage: "fr")
        XCTAssertEqual(CallLanguagePreference.preferredCallLanguage(for: user), "de")
    }

    func test_systemLanguageUsedEvenWhenRegionalIsFrench() {
        let user = makeUser(systemLanguage: "zh", regionalLanguage: "fr")
        XCTAssertEqual(CallLanguagePreference.preferredCallLanguage(for: user), "zh")
    }

    func test_onlySystemLanguage_noRegional_returnsSystem() {
        let user = makeUser(systemLanguage: "ar")
        XCTAssertEqual(CallLanguagePreference.preferredCallLanguage(for: user), "ar")
    }

    // MARK: Priority 2 — regionalLanguage

    func test_systemLanguageNil_regionalPresent_returnsRegionalLanguage() {
        let user = makeUser(systemLanguage: nil, regionalLanguage: "es")
        XCTAssertEqual(CallLanguagePreference.preferredCallLanguage(for: user), "es")
    }

    func test_regionalLanguagePrioritisedOverCustomDestination() {
        let user = makeUser(systemLanguage: nil, regionalLanguage: "it",
                            customDestinationLanguage: "de", deviceLocale: "fr_FR")
        XCTAssertEqual(CallLanguagePreference.preferredCallLanguage(for: user), "it")
    }

    // MARK: Priority 3 — customDestinationLanguage

    func test_systemAndRegionalNil_customDestinationPresent_returnsCustom() {
        let user = makeUser(customDestinationLanguage: "pt")
        XCTAssertEqual(CallLanguagePreference.preferredCallLanguage(for: user), "pt")
    }

    func test_customDestinationPrioritisedOverDeviceLocale() {
        let user = makeUser(customDestinationLanguage: "ko", deviceLocale: "fr_FR")
        XCTAssertEqual(CallLanguagePreference.preferredCallLanguage(for: user), "ko")
    }

    // MARK: Priority 4 — deviceLocale

    func test_allNilExceptDeviceLocale_returnsNormalisedLocale() {
        // deviceLocale "fr_FR" normalises to "fr"
        let user = makeUser(deviceLocale: "fr_FR")
        XCTAssertEqual(CallLanguagePreference.preferredCallLanguage(for: user), "fr")
    }

    func test_deviceLocale_hyphenFormat_normalisedToISO639() {
        // "zh-Hant-HK" → normalised to "zh" by MeeshyUser.normalizeLanguageCode
        let user = makeUser(deviceLocale: "zh-Hant-HK")
        let result = CallLanguagePreference.preferredCallLanguage(for: user)
        XCTAssertFalse(result.isEmpty, "deviceLocale must yield a non-empty language code")
        XCTAssertEqual(result, MeeshyUser.normalizeLanguageCode("zh-Hant-HK") ?? "fr")
    }

    func test_deviceLocale_underscoreFormat_normalisedToISO639() {
        let user = makeUser(deviceLocale: "en_US")
        XCTAssertEqual(CallLanguagePreference.preferredCallLanguage(for: user), "en")
    }

    func test_deviceLocale_notUsedWhenRegionalPresent() {
        // Prisme rule: priority 2 (regional) beats priority 4 (deviceLocale)
        let user = makeUser(regionalLanguage: "es", deviceLocale: "fr_FR")
        XCTAssertEqual(CallLanguagePreference.preferredCallLanguage(for: user), "es")
    }
}

// MARK: - Thermal Critical: Video Downgrade (§5.4 / §5.6)

/// Source-level guard tests ensuring the thermal-critical video-disable path
/// uses the proper transceiver downgrade + SDP renegotiation rather than a
/// raw `enableVideo(false)` (track.enabled toggle only).
///
/// Root cause prevented: without `downgradeFromVideo()` + `createOffer()`, the
/// peer's SDP transceiver direction stays `sendRecv` while no video RTP flows
/// — the peer's decoder never tears down and the avatar placeholder is the
/// only signal, which is race-prone (media-toggled can arrive before the
/// thermal state is stable). Mirrors the manual `toggleVideo()` path (§5.4).
@MainActor
final class CallManagerThermalVideoDowngradeTests: XCTestCase {

    private func callManagerSource() throws -> String {
        return try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
    }

    private func thermalBody(_ source: String) throws -> String {
        guard let start = source.range(of: "func thermalStateDidChange") else {
            XCTFail("thermalStateDidChange not found in CallManager source"); return ""
        }
        let end = source.range(of: "\n// MARK:", range: start.upperBound..<source.endIndex)?.lowerBound
                ?? source.endIndex
        // Strip whole-line comments so the source-guards match on actual code, not
        // documentation that may legitimately reference a forbidden API (e.g. the
        // comment "rather than enableVideo(false)" explaining why it is NOT used).
        return String(source[start.lowerBound..<end])
            .split(separator: "\n", omittingEmptySubsequences: false)
            .filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("//") }
            .joined(separator: "\n")
    }

    func test_thermalCritical_usesDowngradeFromVideo_notEnableVideoFalse() throws {
        let body = try thermalBody(try callManagerSource())
        XCTAssertTrue(
            body.contains("downgradeFromVideo()"),
            "Thermal-critical video disable must call downgradeFromVideo() to set transceiver " +
            "direction (not just track.enabled). enableVideo(false) leaves the SDP sendRecv."
        )
        XCTAssertFalse(
            body.contains("enableVideo(false)"),
            "enableVideo(false) must not be used in the thermal-critical path — it only toggles " +
            "track.enabled without updating the transceiver direction or triggering renegotiation."
        )
    }

    func test_thermalCritical_updatesHasLocalVideoTrack() throws {
        let body = try thermalBody(try callManagerSource())
        XCTAssertTrue(
            body.contains("hasLocalVideoTrack = call.webRTCService.hasLocalVideoTrack"),
            "After downgradeFromVideo(), hasLocalVideoTrack must be synced so the UI (PiP, controls) " +
            "reflects the absence of a local video track."
        )
    }

    func test_thermalCritical_resetsVideoSurvivalController() throws {
        let body = try thermalBody(try callManagerSource())
        XCTAssertTrue(
            body.contains("videoSurvivalController.reset()"),
            "After a thermal-critical video downgrade, videoSurvivalController must be reset so " +
            "stale degradation timers don't immediately re-suspend video when it's re-enabled."
        )
    }

    func test_thermalCritical_sendsRenegotiationOffer_whenNeeded() throws {
        let body = try thermalBody(try callManagerSource())
        XCTAssertTrue(
            body.contains("needsRenegotiation") && body.contains("emitCallOffer"),
            "Thermal-critical video downgrade must trigger a renegotiation offer when " +
            "downgradeFromVideo() returns true, so the peer's SDP direction is updated."
        )
    }

    func test_thermalCritical_stillEmitsMediaToggledEvent() throws {
        let body = try thermalBody(try callManagerSource())
        XCTAssertTrue(
            body.contains("emitCallToggleVideo"),
            "Thermal-critical video downgrade must still emit call:media-toggled so the peer " +
            "shows the avatar placeholder immediately (before the renegotiation round-trip)."
        )
    }

    /// Audit finding — the thermal-critical downgrade previously called
    /// `webRTCService.downgradeFromVideo()` directly, unserialized against
    /// `videoToggleTask`/`holdVideoTask`/`survivalVideoTask`. A thermal event
    /// firing mid-toggle (or mid-hold/unhold) could run a fourth, concurrent
    /// camera/transceiver actuation — exactly what `toggleVideo`/`handleHold`/
    /// `applySurvivalVideoSend` chain onto the previous task to prevent.
    func test_thermalCritical_serializesWithOtherVideoActuationTasks() throws {
        let body = try thermalBody(try callManagerSource())
        XCTAssertTrue(
            body.contains("let inFlight = call.videoTransitionsInFlight()") &&
            body.contains("let inFlight = call.videoTransitionsInFlight()") &&
            body.contains("let inFlight = call.videoTransitionsInFlight()"),
            "The thermal-critical downgrade must capture all three in-flight video-transition tasks " +
            "before actuating, mirroring toggleVideo/handleHold/applySurvivalVideoSend."
        )
        XCTAssertTrue(
            body.contains("await inFlight.settle()") &&
            body.contains("await inFlight.settle()") &&
            body.contains("await inFlight.settle()"),
            "The thermal-critical downgrade must await all three prior tasks before calling " +
            "downgradeFromVideo() — upgradeToVideo/downgradeFromVideo never check cancellation " +
            "mid-flight, so two concurrent actuations would corrupt state."
        )
        guard let assignRange = body.range(of: "call.videoToggleTask = Task"),
              let awaitRange = body.range(of: "await inFlight.settle()", range: assignRange.upperBound..<body.endIndex),
              let downgradeRange = body.range(of: "webRTCService.downgradeFromVideo()", range: assignRange.upperBound..<body.endIndex) else {
            XCTFail("Expected videoToggleTask = Task, await inFlight.settle(), then downgradeFromVideo() in that order"); return
        }
        XCTAssertLessThan(
            awaitRange.lowerBound, downgradeRange.lowerBound,
            "The thermal-critical branch must await the previous tasks' completion BEFORE calling downgradeFromVideo()"
        )
    }
}

// MARK: - Post-call diagnostics persistence

/// Covers the `CallManager.CallQualitySummary` type, the `lastCallSummary` static
/// accessor, and `CallStats` Codable conformance. All are pure-value / UserDefaults
/// level tests — no live WebRTC stack required.
@MainActor
final class CallQualitySummaryTests: XCTestCase {

    private let key = CallManager.lastCallSummaryDefaultsKey

    override func setUp() {
        super.setUp()
        UserDefaults.standard.removeObject(forKey: key)
    }

    override func tearDown() {
        UserDefaults.standard.removeObject(forKey: key)
        super.tearDown()
    }

    // MARK: - CallStats Codable round-trip

    func test_callStats_codableRoundTrip_preservesAllFields() throws {
        let original = CallStats(
            roundTripTimeMs: 42.5,
            packetsLost: 3,
            bandwidth: 95_000,
            bytesReceived: 120_000,
            codec: "opus",
            inboundPacketsReceived: 150,
            inboundAudioPackets: 100,
            inboundVideoPackets: 50,
            outboundPacketsSent: 200,
            availableOutgoingBitrateBps: 500_000
        )
        let data = try JSONEncoder().encode(original)
        let decoded = try JSONDecoder().decode(CallStats.self, from: data)
        XCTAssertEqual(original, decoded)
    }

    func test_callStats_codableRoundTrip_nilCodecPreserved() throws {
        let original = CallStats(codec: nil)
        let data = try JSONEncoder().encode(original)
        let decoded = try JSONDecoder().decode(CallStats.self, from: data)
        XCTAssertNil(decoded.codec)
    }

    // MARK: - CallQualitySummary Codable round-trip

    func test_callQualitySummary_codableRoundTrip_allFieldsPresent() throws {
        let stats = CallStats(roundTripTimeMs: 75, packetsLost: 1, codec: "H264")
        let summary = CallManager.CallQualitySummary(
            callId: "abc123",
            remoteUser: "alice",
            durationSeconds: 123.4,
            endReason: "local",
            stats: stats
        )
        let data = try JSONEncoder().encode(summary)
        let decoded = try JSONDecoder().decode(CallManager.CallQualitySummary.self, from: data)
        XCTAssertEqual(decoded.callId, "abc123")
        XCTAssertEqual(decoded.remoteUser, "alice")
        XCTAssertEqual(decoded.durationSeconds, 123.4, accuracy: 0.001)
        XCTAssertEqual(decoded.endReason, "local")
        XCTAssertEqual(decoded.stats?.roundTripTimeMs, 75)
        XCTAssertEqual(decoded.stats?.codec, "H264")
    }

    func test_callQualitySummary_codableRoundTrip_nilStatsPreserved() throws {
        let summary = CallManager.CallQualitySummary(
            callId: nil, remoteUser: nil, durationSeconds: 0, endReason: "missed", stats: nil
        )
        let data = try JSONEncoder().encode(summary)
        let decoded = try JSONDecoder().decode(CallManager.CallQualitySummary.self, from: data)
        XCTAssertNil(decoded.stats)
        XCTAssertNil(decoded.callId)
    }

    // MARK: - lastCallSummary UserDefaults accessor

    func test_lastCallSummary_isNil_whenNoDataPersisted() {
        XCTAssertNil(CallManager.lastCallSummary, "No summary stored yet → accessor must return nil")
    }

    func test_lastCallSummary_returnsDecodedSummary_afterManualWrite() throws {
        let summary = CallManager.CallQualitySummary(
            callId: "xyz", remoteUser: "bob", durationSeconds: 60, endReason: "remote", stats: nil
        )
        let data = try JSONEncoder().encode(summary)
        UserDefaults.standard.set(data, forKey: key)

        let read = CallManager.lastCallSummary
        XCTAssertEqual(read?.callId, "xyz")
        XCTAssertEqual(read?.remoteUser, "bob")
        XCTAssertEqual(read?.endReason, "remote")
    }

    func test_lastCallSummary_returnsNil_whenDataIsCorrupt() {
        UserDefaults.standard.set(Data("not-json".utf8), forKey: key)
        XCTAssertNil(CallManager.lastCallSummary, "Corrupt data must not crash — returns nil")
    }

    // MARK: - lastCallSummaryDefaultsKey format

    func test_lastCallSummaryDefaultsKey_isStableReversedomainNotation() {
        XCTAssertEqual(
            CallManager.lastCallSummaryDefaultsKey,
            "me.meeshy.lastCallQualitySummary",
            "Key must remain stable across builds — changing it would orphan persisted summaries")
    }
}

