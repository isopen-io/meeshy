import Foundation
import MeeshySDK
import MeeshyUI

@MainActor
final class LiveProfileLoading: ProfileLoading {
    nonisolated deinit {}

    /// Un chat rangé dans le Kernel n'est nommé par aucune fiche, même en commun (#26777).
    private let keptInKernel: @MainActor () -> Set<String>

    init(keptInKernel: @escaping @MainActor () -> Set<String> = { ConversationLockManager.shared.kernelConversationIds }) {
        self.keptInKernel = keptInKernel
    }

    private func nameable(_ conversations: [MeeshyConversation]) -> [MeeshyConversation] {
        ConversationListScope(inKernel: keptInKernel()).nameable(conversations)
    }

    /// Lire n'est pas revalider (#18937) : remettre l'horloge à zéro ici gardait un profil revisité
    /// toutes les quatre minutes `.fresh` pour toujours. La rétention se prolonge dans `storeProfile`,
    /// à chaque revalidation réussie.
    func cachedProfile(for key: String) async -> CacheResult<[MeeshyUser]> {
        await CacheCoordinator.shared.profiles.load(for: key)
    }

    func fetchProfile(handle: String) async throws -> MeeshyUser {
        let user = try await UserService.shared.getProfile(handle: handle, expand: [.presence]).user
        UserDisplayNameCache.shared.trackFromUser(user)
        return user
    }

    func storeProfile(_ user: MeeshyUser, lookupKey: String) async {
        await bestEffort("liveProfileLoading.profiles.save", category: .cache) { try await CacheCoordinator.shared.profiles.save([user], for: user.id) }
        if lookupKey != user.id {
            await bestEffort("liveProfileLoading.profiles.save.2", category: .cache) { try await CacheCoordinator.shared.profiles.save([user], for: lookupKey) }
        }
        await CacheCoordinator.shared.profiles.touch(for: user.id)
        await SearchIndex.shared.indexUsers([user])
    }

    /// Ma fiche gardée suit mon compte (#24912) : toutes les entrées qui me désignent reçoivent mes modifications.
    nonisolated static func repaintOwnEdits(from me: MeeshyUser) async {
        await CacheCoordinator.shared.profiles.repaintEverywhere { $0.carryingOwnEdits(from: me) }
    }

    func cachedStats(for userId: String) async -> CacheResult<[UserStats]> {
        await CacheCoordinator.shared.profileStats.load(for: userId)
    }

    func fetchStats(userId: String) async throws -> UserStats {
        try await UserService.shared.getUserStats(userId: userId)
    }

    func storeStats(_ stats: UserStats, userId: String) async {
        await bestEffort("liveProfileLoading.profileStats.save", category: .cache) { try await CacheCoordinator.shared.profileStats.save([stats], for: userId) }
    }

    func sharedConversations(with userId: String, currentUserId: String) async throws -> [MeeshyConversation] {
        let shared = try await ConversationService.shared.listSharedWith(userId: userId)
        let mapped = shared.map { $0.toConversation(currentUserId: currentUserId) }
        for conversation in mapped {
            await CacheCoordinator.shared.conversations.touch(for: conversation.id)
        }
        return nameable(mapped)
    }

    /// Nos conversations en commun gardées à la dernière ouverture (#24850) : la fiche les peint avant le réseau.
    func cachedSharedConversations(with userId: String) async -> CacheResult<[MeeshyConversation]> {
        switch await CacheCoordinator.shared.profileSharedConversations.load(for: userId) {
        case .fresh(let kept, let age): .fresh(nameable(kept), age: age)
        case .stale(let kept, let age): .stale(nameable(kept), age: age)
        case .expired: .expired
        case .empty: .empty
        }
    }

    func storeSharedConversations(_ conversations: [MeeshyConversation], with userId: String) async {
        await bestEffort("liveProfileLoading.sharedConversations.save", category: .cache) {
            try await CacheCoordinator.shared.profileSharedConversations.save(conversations, for: userId)
        }
    }
}
