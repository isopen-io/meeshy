import Foundation
@testable import Meeshy
import MeeshySDK

/// Double du moteur des réponses suggérées : il répond ce qu'on lui dit, compte ce
/// qu'on lui demande, et peut RETENIR sa réponse pour que le test fasse bouger le
/// monde pendant que « l'appareil rédige ». Une réponse retenue se libère par
/// `release()`, ou tombe quand la tâche appelante est annulée.
@MainActor
final class MockSuggestedReplyEngine: SuggestedReplyEngineProviding {
    nonisolated deinit {}

    let engineName = "mock-engine"
    var isAvailableResult = true
    var suggestResult: Result<[SuggestedReplyCandidate], Error> = .success([])
    var holdsResponse = false
    var onSuggest: (() -> Void)?
    var onCancelPending: (() -> Void)?

    private(set) var isAvailableCallCount = 0
    private(set) var prewarmCallCount = 0
    private(set) var lastPrewarmLanguage: String?
    private(set) var suggestCallCount = 0
    private(set) var lastSuggestContext: SuggestedReplyContext?
    private(set) var lastSuggestLanguage: String?
    private(set) var cancelPendingCallCount = 0
    private var released = false

    func isAvailable(for replyLanguage: String) -> Bool {
        isAvailableCallCount += 1
        return isAvailableResult
    }

    func prewarm(replyLanguage: String) {
        prewarmCallCount += 1
        lastPrewarmLanguage = replyLanguage
    }

    func suggest(context: SuggestedReplyContext, replyLanguage: String) async throws -> [SuggestedReplyCandidate] {
        suggestCallCount += 1
        lastSuggestContext = context
        lastSuggestLanguage = replyLanguage
        onSuggest?()
        while holdsResponse, !released, !Task.isCancelled {
            _ = await cancellableSleep(for: .milliseconds(10))
        }
        try Task.checkCancellation()
        return try suggestResult.get()
    }

    func cancelPending() {
        cancelPendingCallCount += 1
        onCancelPending?()
    }

    func release() {
        released = true
    }

    func reset() {
        isAvailableResult = true
        suggestResult = .success([])
        holdsResponse = false
        onSuggest = nil
        onCancelPending = nil
        isAvailableCallCount = 0
        prewarmCallCount = 0
        lastPrewarmLanguage = nil
        suggestCallCount = 0
        lastSuggestContext = nil
        lastSuggestLanguage = nil
        cancelPendingCallCount = 0
        released = false
    }
}
