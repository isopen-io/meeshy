import Combine
import Foundation
import MeeshySDK

/// Le câblage de production de « Mes cercles » (#13938). Les ViewModels reçoivent leurs dépendances par `init` ; ce
/// fichier est le seul endroit qui nomme les singletons, pour que chaque dépendance reste remplaçable par un double.

/// Le store des liens, lu à la demande : `CacheCoordinator` est un acteur, on l'attend à chaque lecture.
nonisolated enum CirclesLinkStore {
    static let live: @concurrent @Sendable () async -> GRDBCacheStore<String, RelationLink> = {
        await CacheCoordinator.shared.relationLinks
    }
}

/// Les demandes reçues telles que « Demandes » les a gardées (#19449) : la fiche y peint une proposition de cercle avant
/// le réseau. Sans magasin (les témoins), aucune.
nonisolated enum ReceivedCircleRequests {
    static let live: @concurrent @Sendable () async -> [FriendRequest] = {
        await CacheCoordinator.shared.friendRequests
            .loadIgnoringExpiry(for: FriendshipCache.PersistenceKeys.receivedRequests)?.items ?? []
    }

    static let none: @concurrent @Sendable () async -> [FriendRequest] = { [] }
}

extension CirclesViewModel {
    convenience init() {
        self.init(
            relations: RelationsService.shared,
            friendService: FriendService.shared,
            people: CirclePeopleDirectory.shared,
            offlineQueue: OfflineQueue.shared,
            networkMonitor: NetworkMonitor.shared,
            configCache: RelationsConfigDefaultsCache.shared,
            publishClosePeople: { links, people in ClosePeopleWidgetFeed.publish(links: links, people: people) }
        )
    }
}

extension BloodRitualViewModel {
    convenience init(userId: String, displayName: String) {
        self.init(
            userId: userId,
            displayName: displayName,
            relations: RelationsService.shared,
            networkMonitor: NetworkMonitor.shared
        )
    }
}

extension ProfileCircleViewModel {
    convenience init(userId: String) {
        self.init(
            userId: userId,
            relations: RelationsService.shared,
            friendService: FriendService.shared,
            offlineQueue: OfflineQueue.shared,
            networkMonitor: NetworkMonitor.shared,
            cachedReceived: ReceivedCircleRequests.live,
            forgetFriendship: { userId in
                FriendshipCache.shared.didRemoveFriend(userId)
                PresenceManager.shared.forget(userId)
                await FriendshipCache.shared.invalidatePersistedFriendCaches()
            }
        )
    }
}

/// Le magasin des positions qu'on me partage, UN par compte connecté : un autre compte sur le même appareil repart d'un
/// magasin vide, jamais de celui du précédent (une position servie à A ne s'affiche jamais chez B). Son disque chiffré
/// (#24912) est rangé sous le compte, et purgé avec le cache à la déconnexion. Le dernier point d'un partage terminé ne
/// se montre que pour un ami accepté (#24976) : une rupture ou un blocage le retire, et sans liste d'amis rien ne paraît.
enum SharedLocationsLiveHolder {
    private static var current: (userId: String, live: SharedLocationsLive)?

    static func live() -> SharedLocationsLive {
        let userId = AuthManager.shared.currentUser?.id ?? ""
        if let current, current.userId == userId { return current.live }
        let live = SharedLocationsLive(
            viewerId: { userId },
            served: { bounds in try await RelationsService.shared.sharedLocationsSnapshot(within: bounds) },
            connected: MessageSocketManager.shared.$connectionState
                .map { $0 == .connected }
                .eraseToAnyPublisher(),
            keeper: userId.isEmpty ? nil : SharedLocationsDiskKeeper(userId: userId),
            keepsLastSeenOf: { FriendshipCache.shared.isFriend($0) }
        )
        current = (userId, live)
        return live
    }
}

extension SharedLocationsMapViewModel {
    /// `people` : qui nomme les personnes ; la carte unifiée y passe les noms que l'utilisateur leur donne (#24115).
    convenience init(people: CirclePeopleResolving = CirclePeopleDirectory.shared) {
        let live = SharedLocationsLiveHolder.live()
        self.init(
            live: live,
            people: people,
            presence: { PresenceManager.shared.knownPresenceState(for: $0) },
            presenceRefresh: PresenceManager.shared.refreshSignal.$presenceVersion
                .map { _ in () }
                .eraseToAnyPublisher(),
            endings: SharedLocationEndingsLog.log(for: live).$endings.eraseToAnyPublisher()
        )
    }
}
