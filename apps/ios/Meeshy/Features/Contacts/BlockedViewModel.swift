import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

@MainActor
final class BlockedViewModel: ObservableObject {
    @Published var blockedUsers: [BlockedUser] = []
    @Published var loadState: LoadState = .idle

    private let blockService: BlockServiceProviding
    private let networkMonitor: any NetworkMonitorProviding
    private var revalidationTask: Task<Void, Never>?
    private var gestureSubscription: AnyCancellable?
    static let cacheKey = "blocked:list"

    init(
        blockService: BlockServiceProviding = BlockService.shared,
        networkMonitor: any NetworkMonitorProviding = NetworkMonitor.shared,
        ownGestures: AnyPublisher<OwnRelationGesture, Never> = OwnRelationGestures.applied
    ) {
        self.blockService = blockService
        self.networkMonitor = networkMonitor
        gestureSubscription = ownGestures
            .relay(through: OrderedEventLane()) { [weak self] gesture in await self?.receive(gesture) }
    }

    nonisolated deinit {
        revalidationTask?.cancel()
    }

    func loadBlocked(forceNetwork: Bool = false) async {
        let blockService = self.blockService
        let store = await CacheCoordinator.shared.blockedUsers
        let loader = CacheFirstLoader(store: store, key: Self.cacheKey, networkMonitor: networkMonitor)
        revalidationTask?.cancel()
        let fetch: @Sendable () async throws -> [BlockedUser] = { try await blockService.listBlockedUsers() }
        let setLoadState: @MainActor @Sendable (LoadState) -> Void = { [weak self] state in
            self?.loadState = state.collapsedForList(errorMessage: "Erreur lors du chargement")
        }
        let apply: @MainActor @Sendable ([BlockedUser]) -> Void = { [weak self] users in
            self?.blockedUsers = users
        }
        if forceNetwork {
            await loader.refresh(fetch: fetch, setLoadState: setLoadState, apply: apply)
            return
        }
        revalidationTask = await loader.load(fetch: fetch, setLoadState: setLoadState, apply: apply)
    }

    /// Un blocage posé ou levé sur un autre de mes appareils, déjà écrit au cache (#19366) : la liste ouverte s'y
    /// repeint. Une personne débloquée en sort sans lecture ; une personne bloquée se relit, la charge ne la nomme pas.
    func receive(_ gesture: OwnRelationGesture) async {
        guard loadState != .idle else { return }
        switch gesture {
        case .blocked(let userId):
            guard !blockedUsers.contains(where: { $0.id == userId }) else { return }
            await loadBlocked()
        case .unblocked(let userId):
            blockedUsers.removeAll { $0.id == userId }
        case .lowered:
            return
        }
    }

    /// R6-4 incr.2 — unblock via l'outbox durable (survit offline + kill), pas
    /// l'appel REST direct online-only. Retrait optimiste de la liste + flip de
    /// la blocklist canonique (`setBlockedOptimistic`, lue par les swipe labels
    /// ailleurs) ; le dispatcher outbox possède le DELETE réseau. Rollback des
    /// deux sur enqueue-fail ET sur `.exhausted` (même patron que
    /// `BlockActionCoordinator`).
    func unblock(userId: String) async {
        let snapshot = blockedUsers
        let cmid = ClientMutationId.generate()
        blockedUsers.removeAll { $0.id == userId }
        blockService.setBlockedOptimistic(userId: userId, blocked: false)
        observeUnblockOutcome(cmid: cmid, userId: userId, snapshot: snapshot)
        let payload = UnblockUserPayload(clientMutationId: cmid, targetUserId: userId)
        do {
            try await OfflineQueue.shared.enqueue(.unblockUser, payload: payload)
            HapticFeedback.success()
            UIAccessibility.post(notification: .announcement, argument: String(localized: "contacts.blocked.unblock.success", defaultValue: "Utilisateur débloqué", bundle: .main))
        } catch {
            blockedUsers = snapshot
            blockService.setBlockedOptimistic(userId: userId, blocked: true)
            FeedbackToastManager.shared.showError(String(localized: "contacts.blocked.unblock.error", defaultValue: "Impossible de débloquer", bundle: .main))
        }
    }

    private func observeUnblockOutcome(cmid: String, userId: String, snapshot: [BlockedUser]) {
        Task { @MainActor [weak self] in
            let stream = await OfflineQueue.shared.outcomeStream(for: cmid)
            for await event in stream {
                if case .exhausted = event {
                    guard let self else { return }
                    self.blockedUsers = snapshot
                    self.blockService.setBlockedOptimistic(userId: userId, blocked: true)
                    FeedbackToastManager.shared.showError(String(localized: "contacts.blocked.unblock.error", defaultValue: "Impossible de débloquer", bundle: .main))
                }
            }
        }
    }
}
