import Foundation
import MeeshySDK
import MeeshyUI

/// Conversation in-thread search. Owns the cursor for pagination so the
/// legacy ViewModel doesn't have to track it manually. Results land on
/// `ConversationStateStore.searchResults`; the legacy ViewModel mirrors
/// them back into its own `@Published` for view-side compatibility during
/// the incremental split.
@MainActor
final class ConversationSearchHandler {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
    private let state: ConversationStateStore
    private let conversationId: String
    private let messageService: MessageServiceProviding
    private let persistence: MessagePersistenceActor
    private var nextCursor: String?
    /// La recherche en cours : une plus récente dessaisit l'ancienne.
    private var generation = 0

    init(state: ConversationStateStore, conversationId: String, messageService: MessageServiceProviding = MessageService.shared, persistence: MessagePersistenceActor) {
        self.state = state
        self.conversationId = conversationId
        self.messageService = messageService
        self.persistence = persistence
    }

    /// Fresh search: resets the cursor, hydrates `state.searchResults`
    /// from the first page. Queries under 2 chars clear the active query.
    func searchMessages(query: String) async {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count >= 2 else { return clear() }
        nextCursor = nil
        state.searchHasMore = false
        state.currentSearchQuery = trimmed
        await walk(query: trimmed, from: nil)
    }

    /// Ferme la recherche : ce qui est en route n'écrira plus rien.
    func clear() {
        generation &+= 1
        nextCursor = nil
        state.searchResults = []
        state.currentSearchQuery = nil
        state.searchHasMore = false
        state.isSearching = false
    }

    /// In-situ filtered-conversation search: when a query is active with
    /// matches, the conversation window is filtered to ONLY those messages
    /// (rendered as real bubbles, term highlighted). When the query is empty or
    /// yields nothing, the full window is restored. Idempotent — safe to call
    /// after every search / pagination.
    func applyFilterWindow(to store: MessageStore) async {
        if state.currentSearchQuery != nil, !state.searchResults.isEmpty {
            await store.enterSearchMode(ids: state.searchResults.map(\.id))
        } else if case .search = store.windowMode {
            await store.restoreLatestWindow()
        }
    }

    /// La suite des résultats ; sans effet quand il n'y en a plus. Une page ratée laisse
    /// les résultats et le curseur en place : le geste suivant la redemande.
    func loadMoreSearchResults(query: String) async {
        guard let cursor = nextCursor, !state.isSearching else { return }
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count >= 2 else { return }
        await walk(query: trimmed, from: cursor)
    }

    /// Avance jusqu'à la première page qui rend quelque chose : le serveur filtre après lecture, une page
    /// VIDE peut donc être suivie d'une autre (#26907). Même budget que la recherche générale ; au-delà,
    /// `searchHasMore` reste vrai et la personne décide. Une requête remplacée ou fermée en route n'écrit plus rien.
    private func walk(query: String, from start: String?) async {
        generation &+= 1
        let own = generation
        state.isSearching = true
        defer { if own == generation { state.isSearching = false } }
        var cursor = start
        for _ in 0..<ConversationMessageSearchService.emptyPageBudget {
            do {
                let page = try await fetchPage(query: query, cursor: cursor)
                guard own == generation else { return }
                let found = page.data.map { buildSearchResult($0, query: query) }
                state.searchResults = (start == nil ? [] : state.searchResults) + found
                nextCursor = page.cursorPagination?.hasMore == true ? page.cursorPagination?.nextCursor : nil
                state.searchHasMore = nextCursor != nil
                guard found.isEmpty, let next = nextCursor else { return }
                cursor = next
            } catch {
                if start == nil, own == generation { state.searchResults = [] }
                return
            }
        }
    }

    /// Persists the matched messages so the in-situ filtered-conversation view can render them as
    /// real bubbles — including matches that fall outside the currently-loaded window.
    private func fetchPage(query: String, cursor: String?) async throws -> MessagesAPIResponse {
        let response = if let cursor {
            try await messageService.searchWithCursor(conversationId: conversationId, query: query, cursor: cursor)
        } else {
            try await messageService.search(conversationId: conversationId, query: query, limit: 20)
        }
        await bestEffort("conversationSearchHandler.messages.upsertFromAPIMessages", category: .grdb) { try await persistence.upsertFromAPIMessages(response.data, preferredLanguages: ReaderPrism.displayed(for: AuthManager.shared.currentUser, as: .message, in: conversationId)) }
        return response
    }

    private func buildSearchResult(_ apiMsg: APIMessage, query: String) -> SearchResultItem {
        let senderName = apiMsg.sender?.displayName ?? apiMsg.sender?.username ?? "?"
        let content = apiMsg.content ?? ""
        let queryLower = query.lowercased()

        // Original content match takes precedence — that's what the bubble
        // ultimately renders.
        if content.lowercased().contains(queryLower) {
            return SearchResultItem(
                id: apiMsg.id, conversationId: apiMsg.conversationId,
                content: content, matchedText: content, matchType: "content",
                senderName: senderName, senderAvatar: apiMsg.sender?.avatar, createdAt: apiMsg.createdAt
            )
        }

        // Translation match — surface the translation snippet so the user
        // sees why the message matched even if they don't speak the
        // original language.
        if let translations = apiMsg.translations {
            for t in translations where t.translatedContent.lowercased().contains(queryLower) {
                return SearchResultItem(
                    id: apiMsg.id, conversationId: apiMsg.conversationId,
                    content: content, matchedText: t.translatedContent, matchType: "translation",
                    senderName: senderName, senderAvatar: apiMsg.sender?.avatar, createdAt: apiMsg.createdAt
                )
            }
        }

        // Defensive fallback (the gateway shouldn't return a non-matching
        // hit, but if it does we still render the content untouched).
        return SearchResultItem(
            id: apiMsg.id, conversationId: apiMsg.conversationId,
            content: content, matchedText: content, matchType: "content",
            senderName: senderName, senderAvatar: apiMsg.sender?.avatar, createdAt: apiMsg.createdAt
        )
    }
}
