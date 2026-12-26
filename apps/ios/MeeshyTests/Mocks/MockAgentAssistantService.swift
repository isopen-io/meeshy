import Foundation
import MeeshySDK
@testable import Meeshy

/// `AgentAssistantServiceProviding` en mémoire : chaque geste rend ce qu'on lui a dit, note ses appels, et peut être
/// RETENU (`hold`) pour jouer une réponse lente pendant que la personne fait autre chose.
final class MockAgentAssistantService: AgentAssistantServiceProviding, @unchecked Sendable {
    enum Call: Equatable {
        case state
        case activate(String)
        case deactivate(String)
        case update(AgentSettingsChange)
        case forget
    }

    private let lock = NSLock()
    private var recorded: [Call] = []
    private var held: [CheckedContinuation<Void, Never>] = []
    private var isHolding = false

    var stateResult: Result<AgentAssistantState, Error> = .success(MockAgentAssistantService.served())
    var activateResults: [AgentGestureOutcome] = []
    var deactivateResults: [AgentGestureOutcome] = []
    var updateResults: [AgentGestureOutcome] = []
    var forgetResults: [AgentGestureOutcome] = []

    var calls: [Call] { lock.withLock { recorded } }
    var heldCount: Int { lock.withLock { held.count } }

    static func served(
        available: Bool = true,
        granted: Bool = false,
        policyVersion: String = "v1",
        conversationId: String? = nil,
        remaining: Int = 30,
        settings: AgentSettings = .defaults
    ) -> AgentAssistantState {
        AgentAssistantState(available: available, provider: "anthropic", granted: granted, policyVersion: policyVersion,
                            conversationId: conversationId, quota: AgentQuota(limit: 30, remaining: remaining), settings: settings)
    }

    func hold() { lock.withLock { isHolding = true } }

    /// Laisse passer les appels retenus, dans l'ordre, et ceux qui suivront.
    func release() {
        let waiting = lock.withLock { () -> [CheckedContinuation<Void, Never>] in
            isHolding = false
            defer { held = [] }
            return held
        }
        waiting.forEach { $0.resume() }
    }

    func state() async throws -> AgentAssistantState {
        let result = lock.withLock { stateResult }
        await record(.state)
        return try result.get()
    }

    func activate(policyVersion: String) async -> AgentGestureOutcome {
        await record(.activate(policyVersion))
        return lock.withLock { activateResults.isEmpty ? .failed : activateResults.removeFirst() }
    }

    func deactivate(policyVersion: String) async -> AgentGestureOutcome {
        await record(.deactivate(policyVersion))
        return lock.withLock { deactivateResults.isEmpty ? .failed : deactivateResults.removeFirst() }
    }

    func update(_ change: AgentSettingsChange) async -> AgentGestureOutcome {
        await record(.update(change))
        return lock.withLock { updateResults.isEmpty ? .failed : updateResults.removeFirst() }
    }

    func forgetExchange() async -> AgentGestureOutcome {
        await record(.forget)
        return lock.withLock { forgetResults.isEmpty ? .failed : forgetResults.removeFirst() }
    }

    private func record(_ call: Call) async {
        let mustWait = lock.withLock { () -> Bool in
            recorded.append(call)
            return isHolding
        }
        guard mustWait else { return }
        await withCheckedContinuation { continuation in
            let passes = lock.withLock { () -> Bool in
                guard isHolding else { return true }
                held.append(continuation)
                return false
            }
            if passes { continuation.resume() }
        }
    }
}
