import Foundation

// MARK: - Protocol

/// L'agent Meeshy côté REST (#24284) : lire l'état, activer ou couper, régler, oublier l'échange. Le service ne décide
/// de rien — la passerelle juge la disponibilité, l'accord et le quota ; il traduit ses refus en issues typées.
public protocol AgentAssistantServiceProviding: Sendable {
    /// `GET /me/agent`.
    func state() async throws -> AgentAssistantState
    /// `PUT /me/agent { granted: true }` — l'accord sur la version LUE à l'écran ; ouvre aussi la conversation.
    func activate(policyVersion: String) async -> AgentGestureOutcome
    /// `PUT /me/agent { granted: false }` — marche même quand l'agent est indisponible.
    func deactivate(policyVersion: String) async -> AgentGestureOutcome
    /// `PATCH /me/agent/settings` — une seule clé.
    func update(_ change: AgentSettingsChange) async -> AgentGestureOutcome
    /// `POST /me/agent/forget` — la conversation est supprimée des deux côtés ; l'accord et les réglages restent.
    func forgetExchange() async -> AgentGestureOutcome
}

/// Un geste que la personne attend, le doigt sur l'écran : ses refus gardent leur code machine et rien ne se rejoue en
/// silence — un 503 veut dire « l'agent ne répond pas », pas « réessaie pendant six secondes ».
private struct AgentGestureEndpoint: MeeshyEndpoint {
    let endpoint: MeEndpoint
    var path: String { endpoint.path }
    var retryPolicy: MeeshyEndpointRetryPolicy { .never }
    var rejectionPolicy: MeeshyEndpointRejectionPolicy { .structured }
}

public final class AgentAssistantService: AgentAssistantServiceProviding, Sendable {
    public static let shared = AgentAssistantService()
    private let api: APIClientProviding

    init(api: APIClientProviding = APIClient.shared) {
        self.api = api
    }

    public func state() async throws -> AgentAssistantState {
        let response: APIResponse<AgentAssistantState> = try await api.request(
            MeEndpoint.agent, method: "GET", body: nil, queryItems: nil
        )
        return response.data
    }

    public func activate(policyVersion: String) async -> AgentGestureOutcome {
        await outcome {
            try await self.api.put(AgentGestureEndpoint(endpoint: MeEndpoint.agent), body: Switch(granted: true, policyVersion: policyVersion))
        }
    }

    /// Couper garde les réessais du transport : c'est le seul geste qui doit aboutir même sur un réseau qui trébuche.
    public func deactivate(policyVersion: String) async -> AgentGestureOutcome {
        await outcome {
            try await self.api.put(TypedRefusals(MeEndpoint.agent), body: Switch(granted: false, policyVersion: policyVersion))
        }
    }

    public func update(_ change: AgentSettingsChange) async -> AgentGestureOutcome {
        await outcome {
            try await self.api.patch(AgentGestureEndpoint(endpoint: MeEndpoint.agentSettings), body: change)
        }
    }

    public func forgetExchange() async -> AgentGestureOutcome {
        await outcome {
            try await self.api.post(AgentGestureEndpoint(endpoint: MeEndpoint.agentForget), body: NoBody())
        }
    }

    private func outcome(_ send: () async throws -> APIResponse<AgentAssistantState>) async -> AgentGestureOutcome {
        do {
            return .saved(try await send().data)
        } catch MeeshyError.rejected(let refusal) {
            return Self.outcome(statusCode: refusal.statusCode, code: refusal.code)
        } catch MeeshyError.server(let status, _) {
            return Self.outcome(statusCode: status, code: nil)
        } catch {
            return .failed
        }
    }

    private static func outcome(statusCode: Int, code: String?) -> AgentGestureOutcome {
        switch (statusCode, code) {
        case (409, "CONSENT_POLICY_VERSION_MISMATCH"): return .policyChanged
        case (409, _): return .busy
        case (429, _): return .tooManyRequests
        case (503, _): return .unavailable
        default: return .failed
        }
    }

    private struct Switch: Encodable {
        let granted: Bool
        let policyVersion: String
    }

    private struct NoBody: Encodable {}
}
