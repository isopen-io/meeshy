import SwiftUI
import MeeshySDK
import MeeshyUI

/// Les suggestions d'amis (#21315, la file des 100 dernières disponibles #26118) : peintes depuis le cache, revalidées en silence, écartées
/// de façon optimiste. Sert la bande de la liste de conversations et la section de la vue Amis.
@MainActor
final class FriendSuggestionsViewModel: ObservableObject {
    @Published private(set) var suggestions: [FriendSuggestion] = []
    @Published private(set) var loadState: LoadState = .idle

    nonisolated static let cacheKey = "friend-suggestions:today"

    private let service: FriendSuggestionServiceProviding
    private let networkMonitor: any NetworkMonitorProviding
    private let conversationCreator: ConversationCreating
    private let currentUserId: String
    private var revalidationTask: Task<Void, Never>?
    /// Les personnes écartées pendant cette session : une revalidation partie avant l'écart
    /// ne les ramène pas.
    private var dismissedIds: Set<String> = []

    init(
        service: FriendSuggestionServiceProviding = FriendSuggestionService.shared,
        networkMonitor: any NetworkMonitorProviding = NetworkMonitor.shared,
        conversationCreator: ConversationCreating = ConversationCreator(),
        currentUserId: String = AuthManager.shared.currentUser?.id ?? ""
    ) {
        self.service = service
        self.networkMonitor = networkMonitor
        self.conversationCreator = conversationCreator
        self.currentUserId = currentUserId
    }

    nonisolated deinit {
        revalidationTask?.cancel()
    }

    // MARK: - Lecture

    func load(forceNetwork: Bool = false) async {
        let service = self.service
        let store = await CacheCoordinator.shared.friendSuggestions
        let loader = CacheFirstLoader(store: store, key: Self.cacheKey, networkMonitor: networkMonitor)
        revalidationTask?.cancel()
        let fetch: @Sendable () async throws -> [FriendSuggestion] = {
            try await service.suggestions().suggestions
        }
        let setLoadState: @MainActor @Sendable (LoadState) -> Void = { [weak self] state in
            self?.loadState = state
        }
        let apply: @MainActor @Sendable ([FriendSuggestion]) -> Void = { [weak self] served in
            guard let self else { return }
            self.suggestions = served.filter { !self.dismissedIds.contains($0.id) }
            NotificationCenter.default.post(name: .friendSuggestionsServed, object: self.suggestions)
        }
        if forceNetwork {
            await loader.refresh(fetch: fetch, setLoadState: setLoadState, apply: apply)
            return
        }
        revalidationTask = await loader.load(fetch: fetch, setLoadState: setLoadState, apply: apply)
    }

    // MARK: - Écarter

    /// Retire la personne tout de suite ; la remet à sa place si le serveur refuse.
    func dismiss(userId: String) async {
        guard let index = suggestions.firstIndex(where: { $0.id == userId }) else { return }
        let removed = suggestions[index]
        suggestions = suggestions.filter { $0.id != userId }
        dismissedIds.insert(userId)
        do {
            try await service.dismiss(userId: userId)
            await persist()
        } catch {
            dismissedIds.remove(userId)
            suggestions = OptimisticRollback.restoring(removed, at: index, into: suggestions)
            FeedbackToastManager.shared.showError(
                String(localized: "friends.suggestion.dismiss.error", defaultValue: "Impossible d'écarter cette suggestion", bundle: .main)
            )
        }
    }

    // MARK: - Écrire

    /// « Écrire » — ouvre (ou crée) la conversation directe avec la personne proposée. `nil` si la
    /// création échoue ; l'appelant reste maître de la navigation.
    func startConversation(with userId: String) async -> Conversation? {
        await conversationCreator.openDirectConversation(with: userId, currentUserId: currentUserId)
    }

    private func persist() async {
        let store = await CacheCoordinator.shared.friendSuggestions
        let kept = suggestions
        await bestEffort("friendSuggestionsViewModel.store.save", category: .cache) {
            try await store.savePreservingFreshness(kept, for: Self.cacheKey)
        }
    }
}
