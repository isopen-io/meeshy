import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

@MainActor
final class CommunityAddChannelViewModel: ObservableObject, CommunityAddChannelModeling {
    nonisolated deinit {}

    @Published private(set) var conversations: [APIConversation] = []
    @Published private(set) var titles: [String: String] = [:]
    @Published private(set) var isLoading = true
    @Published private(set) var isLoadingMore = false
    @Published private(set) var hasMore = false
    @Published private(set) var isAdding: String?
    @Published private(set) var errorMessage: String?
    @Published var searchText = ""
    @Published var showMoveConfirm = false
    @Published private(set) var pendingMoveConversation: APIConversation?

    let communityId: String
    private var currentOffset = 0
    private let pageSize = 20
    private let communityService: CommunityServiceProviding
    private let conversationService: ConversationServiceProviding
    private let currentUserId: @MainActor () -> String
    private let keptInKernel: @MainActor () -> Set<String>
    private let onAdded: () -> Void

    init(
        communityId: String,
        onAdded: @escaping () -> Void,
        communityService: CommunityServiceProviding = CommunityService.shared,
        conversationService: ConversationServiceProviding = ConversationService.shared,
        currentUserId: @escaping @MainActor () -> String = { AuthManager.shared.currentUser?.id ?? "" },
        keptInKernel: @escaping @MainActor () -> Set<String> = { ConversationListScope.keptInKernel() }
    ) {
        self.communityId = communityId
        self.onAdded = onAdded
        self.communityService = communityService
        self.conversationService = conversationService
        self.currentUserId = currentUserId
        self.keptInKernel = keptInKernel
    }

    /// Ce qui se propose : hors de cette communauté, et jamais un chat rangé dans le Kernel (#26777).
    private func offered(_ page: [APIConversation]) -> [APIConversation] {
        let kept = keptInKernel()
        return page.filter { $0.communityId != communityId && !kept.contains($0.id) }
    }

    func load() async {
        isLoading = true
        defer { isLoading = false }

        do {
            let response = try await conversationService.list(offset: 0, limit: pageSize)
            conversations = offered(response.data)
            titles = communityConversationTitles(conversations, readerId: currentUserId())
            currentOffset = response.data.count
            hasMore = response.data.count >= pageSize
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func loadMore() async {
        guard !isLoadingMore else { return }
        isLoadingMore = true
        defer { isLoadingMore = false }

        do {
            let response = try await conversationService.list(offset: currentOffset, limit: pageSize)
            let known = Set(conversations.map(\.id))
            let newItems = offered(response.data).filter { !known.contains($0.id) }
            conversations.append(contentsOf: newItems)
            titles.merge(communityConversationTitles(newItems, readerId: currentUserId()), uniquingKeysWith: { _, latest in latest })
            currentOffset += response.data.count
            hasMore = response.data.count >= pageSize
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func handleTap(_ conversation: APIConversation) {
        if conversation.communityId != nil && conversation.communityId != communityId {
            pendingMoveConversation = conversation
            showMoveConfirm = true
        } else {
            Task { await addConversation(conversation) }
        }
    }

    func confirmMove() {
        guard let conversation = pendingMoveConversation else { return }
        pendingMoveConversation = nil
        Task { await addConversation(conversation) }
    }

    func cancelMove() {
        pendingMoveConversation = nil
    }

    private func addConversation(_ conversation: APIConversation) async {
        isAdding = conversation.id
        errorMessage = nil
        defer { isAdding = nil }

        do {
            _ = try await communityService.addConversation(communityId: communityId, conversationId: conversation.id)
            conversations.removeAll { $0.id == conversation.id }
            onAdded()
        } catch {
            errorMessage = CommunityAdditionBudget.Refusal.text(of: error)
        }
    }
}
