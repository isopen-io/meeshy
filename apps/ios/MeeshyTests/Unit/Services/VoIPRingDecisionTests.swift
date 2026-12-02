import XCTest
@testable import Meeshy

/// N5 (#18942) — un push VoIP reçu sans compte actif ne fait plus sonner CallKit au nom de l'appelant.
final class VoIPRingDecisionTests: XCTestCase {

    private let callPayload: [AnyHashable: Any] = ["type": "call", "callId": "call-1", "callerName": "Bob"]

    func test_decide_withoutActiveAccount_isPhantom() {
        XCTAssertEqual(VoIPRingDecision.decide(payload: callPayload, activeUserId: nil), .phantom(.noActiveAccount))
        XCTAssertEqual(VoIPRingDecision.decide(payload: callPayload, activeUserId: " "), .phantom(.noActiveAccount))
    }

    func test_decide_withActiveAccount_rings() {
        XCTAssertEqual(VoIPRingDecision.decide(payload: callPayload, activeUserId: "alice"), .ring)
        XCTAssertEqual(VoIPRingDecision.decide(payload: ["type": "voip_call", "callId": "c"], activeUserId: "alice"), .ring)
    }

    func test_decide_malformedPayload_isPhantomWhateverTheAccount() {
        XCTAssertEqual(VoIPRingDecision.decide(payload: ["type": "call"], activeUserId: "alice"), .phantom(.malformedPayload))
        XCTAssertEqual(VoIPRingDecision.decide(payload: ["type": "call", "callId": ""], activeUserId: "alice"), .phantom(.malformedPayload))
        XCTAssertEqual(VoIPRingDecision.decide(payload: ["type": "new_message", "callId": "c"], activeUserId: nil), .phantom(.malformedPayload))
    }

    func test_pushRegistry_decidesBeforeReportingAnyIncomingCall() throws {
        let source = try AppSourceGuard.unit("Meeshy/Features/Call/Services/VoIPPushManager.swift")
        let decision = try XCTUnwrap(source.range(of: "VoIPRingDecision.decide(payload: data, activeUserId:"))
        let ring = try XCTUnwrap(source.range(of: "reportIncomingVoIPCall("))
        XCTAssertLessThan(decision.lowerBound, ring.lowerBound)
        XCTAssertTrue(source.contains("AuthManager.shared.persistedActiveUserId"))
    }
}
