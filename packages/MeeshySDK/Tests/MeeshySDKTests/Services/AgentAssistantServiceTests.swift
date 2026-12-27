import XCTest
@testable import MeeshySDK

/// `AgentAssistantService` (#24284) : l'état servi par la passerelle, l'accord sur la version lue, un réglage à la fois,
/// et les refus lus par leur CODE, jamais par leur phrase.
final class AgentAssistantServiceTests: XCTestCase {

    private func makeSUT() -> (service: AgentAssistantService, api: MockAPIClient) {
        let api = MockAPIClient()
        return (AgentAssistantService(api: api), api)
    }

    private func stateJSON(granted: Bool = true, tone: String = "calm", extra: String = "") -> String {
        """
        {"success":true,"data":{"available":true,"provider":"anthropic","granted":\(granted),\
        "grantedAt":\(granted ? "\"2026-12-26T08:00:00.000Z\"" : "null"),"policyVersion":"2026-12-17",\
        "conversationId":\(granted ? "\"65f000000000000000000001\"" : "null"),"quota":{"limit":30,"remaining":12},\
        "settings":{"tone":"\(tone)","length":"medium","language":null,"interests":["cuisine"],"avoid":[]}\(extra)}}
        """
    }

    func test_state_readsWhatTheGatewayServes() async throws {
        let (service, api) = makeSUT()
        api.stubWire("/me/agent", json: stateJSON())
        let state = try await service.state()
        XCTAssertEqual(api.lastRequest?.method, "GET")
        XCTAssertTrue(state.available)
        XCTAssertEqual(state.provider, "anthropic")
        XCTAssertTrue(state.granted)
        XCTAssertEqual(state.conversationId, "65f000000000000000000001")
        XCTAssertEqual(state.quota, AgentQuota(limit: 30, remaining: 12))
        XCTAssertEqual(state.settings, AgentSettings(tone: .calm, length: .medium, language: nil, interests: ["cuisine"], avoid: []))
    }

    func test_state_unknownTone_readsAsTheDefault_neverAsAnError() async throws {
        let (service, api) = makeSUT()
        api.stubWire("/me/agent", json: stateJSON(tone: "poetic"))
        let state = try await service.state()
        XCTAssertEqual(state.settings.tone, .friendly)
        XCTAssertEqual(state.settings.length, .medium)
    }

    func test_activate_sendsTheVersionReadOnScreen_andNeverReplaysInSilence() async {
        let (service, api) = makeSUT()
        api.stubWire("/me/agent", json: stateJSON())
        let outcome = await service.activate(policyVersion: "2026-12-17")
        XCTAssertEqual(api.lastRequest?.method, "PUT")
        XCTAssertEqual(api.lastRequest?.bodyJSON?.keys.sorted(), ["granted", "policyVersion"])
        XCTAssertEqual(api.lastRequest?.bodyJSON?["granted"] as? Bool, true)
        XCTAssertEqual(api.lastRequest?.bodyJSON?["policyVersion"] as? String, "2026-12-17")
        XCTAssertEqual(api.lastRequest?.rejectionPolicy, .structured, "sans enveloppe, deux 409 différents se confondraient")
        guard case .saved(let state) = outcome else { return XCTFail("\(outcome)") }
        XCTAssertTrue(state.granted)
    }

    func test_deactivate_sendsTheWithdrawal() async {
        let (service, api) = makeSUT()
        api.stubWire("/me/agent", json: stateJSON(granted: false))
        let outcome = await service.deactivate(policyVersion: "2026-12-17")
        XCTAssertEqual(api.lastRequest?.method, "PUT")
        XCTAssertEqual(api.lastRequest?.bodyJSON?["granted"] as? Bool, false)
        guard case .saved(let state) = outcome else { return XCTFail("\(outcome)") }
        XCTAssertFalse(state.granted)
    }

    func test_update_sendsOneKeyOnly() async {
        let (service, api) = makeSUT()
        api.stubWire("/me/agent/settings", json: stateJSON())
        _ = await service.update(.tone(.funny))
        XCTAssertEqual(api.lastRequest?.method, "PATCH")
        XCTAssertEqual(api.lastRequest?.bodyJSON?.keys.sorted(), ["tone"])
        XCTAssertEqual(api.lastRequest?.bodyJSON?["tone"] as? String, "funny")
        _ = await service.update(.interests(["cuisine", "football"]))
        XCTAssertEqual(api.lastRequest?.bodyJSON?.keys.sorted(), ["interests"])
    }

    func test_update_languageOfTheMessage_isAnExplicitNull() async throws {
        let json = try JSONSerialization.jsonObject(with: JSONEncoder().encode(AgentSettingsChange.language(nil))) as? [String: Any]
        XCTAssertEqual(json?.keys.sorted(), ["language"])
        XCTAssertTrue(json?["language"] is NSNull)
    }

    func test_forgetExchange_postsAndReadsTheStateThatRemains() async {
        let (service, api) = makeSUT()
        api.stubWire("/me/agent/forget", json: stateJSON(extra: ",\"erased\":true"))
        let outcome = await service.forgetExchange()
        XCTAssertEqual(api.lastRequest?.method, "POST")
        guard case .saved = outcome else { return XCTFail("\(outcome)") }
    }

    func test_refusals_areReadByTheirCode() async {
        let refusals: [(Error, AgentGestureOutcome)] = [
            (MeeshyError.rejected(APIRejection(statusCode: 409, code: "CONSENT_POLICY_VERSION_MISMATCH", message: "x")), .policyChanged),
            (MeeshyError.rejected(APIRejection(statusCode: 409, code: "AGENT_BUSY", message: "x")), .busy),
            (MeeshyError.server(statusCode: 503, message: "x"), .unavailable),
            (MeeshyError.server(statusCode: 429, message: "x"), .tooManyRequests),
            (MeeshyError.server(statusCode: 500, message: "x"), .failed),
            (URLError(.notConnectedToInternet), .failed),
        ]
        for (error, expected) in refusals {
            let (service, api) = makeSUT()
            api.stubError("/me/agent", error: error)
            let outcome = await service.activate(policyVersion: "2026-12-17")
            XCTAssertEqual(outcome, expected)
        }
    }

    // MARK: - Les sujets

    func test_topicRule_refusesWhatTheGatewayWouldRefuse() {
        XCTAssertEqual(AgentTopicRule.cleaned("  cuisine  "), "cuisine")
        XCTAssertNil(AgentTopicRule.cleaned("   "))
        XCTAssertNil(AgentTopicRule.cleaned("a\nb"))
        XCTAssertNil(AgentTopicRule.cleaned("a\u{2028}b"))
        XCTAssertNil(AgentTopicRule.cleaned(String(repeating: "a", count: 61)))
        XCTAssertNotNil(AgentTopicRule.cleaned(String(repeating: "a", count: 60)))
    }

    func test_topicRule_adding_refusesDuplicatesAndAFullList() {
        XCTAssertEqual(AgentTopicRule.adding("football", to: ["cuisine"]), ["cuisine", "football"])
        XCTAssertNil(AgentTopicRule.adding("Cuisine", to: ["cuisine"]))
        XCTAssertNil(AgentTopicRule.adding("onze", to: (1...10).map { "sujet \($0)" }))
    }

    func test_state_survivesACacheRoundTrip() throws {
        let state = AgentAssistantState(available: true, provider: "anthropic", granted: true, policyVersion: "v1", conversationId: "c1",
                                        quota: AgentQuota(limit: 30, remaining: 2),
                                        settings: AgentSettings.defaults.applying(.language("en")).applying(.avoid(["politique"])))
        XCTAssertEqual(try JSONDecoder().decode(AgentAssistantState.self, from: JSONEncoder().encode(state)), state)
    }
}
