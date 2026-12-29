import Foundation

extension ConversationStore {

    /// Apply a mutation to a `ConversationUserState` snapshot without
    /// any version bump. Pure function (no I/O, no side effects).
    func applyLocally(_ mutation: UserStateMutation, on state: ConversationUserState) -> ConversationUserState {
        var s = state
        switch mutation {
        case .setPinned(let v): s.isPinned = v
        case .setMuted(let v): s.isMuted = v
        case .setMentionsOnly(let v): s.mentionsOnly = v
        case .setArchived(let v): s.isArchived = v
        case .setCustomName(let v): s.customName = v
        case .setTranslationDisplay(let v): s.translationDisplay = v
        case .setReaction(let v): s.reaction = v
        case .setSection(let id): s.sectionId = id
        case .setOrderInCategory(let v): s.orderInCategory = v
        case .setTags(let v): s.tags = v
        case .addTag(let t):
            if !s.tags.contains(t) { s.tags.append(t) }
        case .removeTag(let t):
            s.tags.removeAll { $0 == t }
        case .setClearHistoryBefore(let d): s.clearHistoryBefore = d
        case .markAsRead:
            s.unreadCount = 0
            s.lastReadAt = Date()
        case .markAsUnread:
            // Server is authoritative for unread count; locally we hint
            // ≥ 1 so the UI badge appears immediately.
            if s.unreadCount == 0 { s.unreadCount = 1 }
            s.lastReadAt = nil
            s.readThroughServerAt = nil
        case .deleteForUser:
            s.deletedForUserAt = Date()
        case .leave:
            // Visibility-wise treated like a soft delete on the user's
            // side. The server will eventually broadcast the participant
            // leave event; we just clear the local view.
            s.deletedForUserAt = Date()
        case .setLocked(let v):
            s.isLocked = v
        }
        return s
    }

    // MARK: - Dispatch routing

    /// Internal dispatch outcome carrying the row the server serves after a
    /// PUT-style mutation (its `version` included). Local-only and lifecycle
    /// outcomes use `.completed(served: nil)`.
    enum DispatchOutcome: Sendable {
        case completed(served: APIConversationPreferences?)
        case failedPermanent(reason: String)
        case failedTransient(reason: String)
    }

    func dispatch(_ task: OutboxTask) async -> DispatchOutcome {
        switch task.mutation {
        case .setPinned, .setMuted, .setMentionsOnly, .setArchived,
             .setCustomName, .setTranslationDisplay, .setReaction, .setSection, .setOrderInCategory,
             .setTags, .addTag, .removeTag, .setClearHistoryBefore:
            return await dispatchPreferencesUpdate(task: task)

        case .markAsRead:
            return await runVoid { try await self.conversationService.markRead(conversationId: task.convId) }
        case .markAsUnread:
            return await runVoid { try await self.conversationService.markUnread(conversationId: task.convId) }
        case .deleteForUser:
            return await runVoid { try await self.conversationService.deleteForMe(conversationId: task.convId) }
        case .leave:
            return await runVoid { try await self.conversationService.leave(conversationId: task.convId) }

        case .setLocked:
            // Local-only — dispatch is a no-op success.
            return .completed(served: nil)
        }
    }

    private func dispatchPreferencesUpdate(task: OutboxTask) async -> DispatchOutcome {
        let request: UpdateConversationPreferencesRequest
        switch task.mutation {
        case .setPinned(let v): request = UpdateConversationPreferencesRequest(isPinned: v)
        case .setMuted(let v): request = UpdateConversationPreferencesRequest(isMuted: v)
        case .setMentionsOnly(let v): request = UpdateConversationPreferencesRequest(mentionsOnly: v)
        case .setArchived(let v): request = UpdateConversationPreferencesRequest(isArchived: v)
        case .setCustomName(let v): request = UpdateConversationPreferencesRequest(customName: v)
        case .setTranslationDisplay(let v): request = UpdateConversationPreferencesRequest(translationDisplay: v)
        case .setReaction(let v): request = UpdateConversationPreferencesRequest(reaction: v)
        case .setSection(let id): request = UpdateConversationPreferencesRequest(categoryId: id)
        case .setOrderInCategory: request = UpdateConversationPreferencesRequest()
        case .setTags(let v): request = UpdateConversationPreferencesRequest(tags: v)
        case .addTag, .removeTag:
            // The Store should resolve add/remove to the final tags
            // array via `applyLocally` before enqueueing setTags, but
            // if a raw add/remove makes it here we forward the current
            // local state.
            let tags = conversations[task.convId]?.userState.tags ?? []
            request = UpdateConversationPreferencesRequest(tags: tags)
        case .setClearHistoryBefore:
            // The request type doesn't expose clearHistoryBefore in the
            // current PreferenceService surface; treat as success
            // locally until the server endpoint is wired.
            return .completed(served: nil)
        default:
            return .completed(served: nil)
        }

        do {
            let updated = try await preferenceService.updateConversationPreferences(
                conversationId: task.convId,
                request: request
            )
            return .completed(served: updated)
        } catch {
            return classifyError(error)
        }
    }

    private func runVoid(_ op: @Sendable () async throws -> Void) async -> DispatchOutcome {
        do {
            try await op()
            return .completed(served: nil)
        } catch {
            return classifyError(error)
        }
    }

    private func classifyError(_ error: Error) -> DispatchOutcome {
        // Errors with an HTTP status code in 4xx → permanent (caller
        // sent garbage; rollback). Everything else → transient (network
        // / 5xx; retry).
        // Un 403 arrive sous son propre cas (`APIClient`) : l'accès est refusé, le rejouer ne changerait rien.
        if case .forbidden(let refusal, _) = error as? MeeshyError {
            return .failedPermanent(reason: refusal ?? "HTTP 403")
        }
        if let me = error as? MeeshyError, case .server(let status, let msg) = me, (400..<500).contains(status) {
            let reason = msg.isEmpty ? "HTTP \(status)" : msg
            return .failedPermanent(reason: reason)
        }
        return .failedTransient(reason: String(describing: error))
    }
}
