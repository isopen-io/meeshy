import SwiftUI
import MeeshySDK

@MainActor
public protocol ProfileLoading: AnyObject, Sendable {
    func cachedProfile(for key: String) async -> CacheResult<[MeeshyUser]>
    func fetchProfile(handle: String) async throws -> MeeshyUser
    func storeProfile(_ user: MeeshyUser, lookupKey: String) async
    func cachedStats(for userId: String) async -> CacheResult<[UserStats]>
    func fetchStats(userId: String) async throws -> UserStats
    func storeStats(_ stats: UserStats, userId: String) async
    func sharedConversations(with userId: String, currentUserId: String) async throws -> [MeeshyConversation]
    /// Nos conversations en commun telles que la dernière lecture les a gardées : la fiche les peint avant le réseau.
    func cachedSharedConversations(with userId: String) async -> CacheResult<[MeeshyConversation]>
    func storeSharedConversations(_ conversations: [MeeshyConversation], with userId: String) async
}

/// Un chargeur sans magasin ne garde rien : la fiche attend le réseau, comme avant.
public extension ProfileLoading {
    func cachedSharedConversations(with userId: String) async -> CacheResult<[MeeshyConversation]> { .empty }
    func storeSharedConversations(_ conversations: [MeeshyConversation], with userId: String) async {}
}

private struct ProfileLoadingKey: EnvironmentKey {
    static let defaultValue: (any ProfileLoading)? = nil
}

public extension EnvironmentValues {
    var profileLoading: (any ProfileLoading)? {
        get { self[ProfileLoadingKey.self] }
        set { self[ProfileLoadingKey.self] = newValue }
    }
}
