import Combine
import Foundation
import MeeshySDK

/// Ce qu'un AUTRE de mes appareils vient de faire d'une relation (#19366) : un lien baissé, une personne bloquée ou
/// débloquée. Le geste s'applique à ce qui est déjà gardé (pastilles, liens, amis, blocages, « Mes proches ») sans rien
/// relire ; ce que la charge ne dit pas (la progression, le nom d'une personne bloquée) se relit quand son écran s'ouvre.
///
/// Les gestes passent un à un, dans l'ordre. L'écho de mon propre geste ne trouve rien à changer.
@MainActor
final class OwnRelationGestures {
    static let shared = OwnRelationGestures(gestures: RelationEvents.ownGestures)

    /// Le geste, une fois les magasins à jour : un écran ouvert s'y repeint depuis le cache.
    static var applied: AnyPublisher<OwnRelationGesture, Never> { shared.applied.eraseToAnyPublisher() }

    let applied = PassthroughSubject<OwnRelationGesture, Never>()

    private let directory: AvatarCircleDirectory
    private let viewerId: @MainActor () -> String?
    private let forgetFriend: @MainActor (String) -> Void
    private let refreshClosePeople: @MainActor () async -> Void
    private let openSheet: @MainActor (String) -> ProfileCircleViewModel?
    private var subscription: AnyCancellable?

    init(
        gestures: AnyPublisher<OwnRelationGesture, Never>,
        directory: AvatarCircleDirectory = .shared,
        viewerId: @escaping @MainActor () -> String? = { AuthManager.shared.currentUser?.id },
        forgetFriend: @escaping @MainActor (String) -> Void = OwnRelationGestures.forgetLiveFriend,
        refreshClosePeople: @escaping @MainActor () async -> Void = { await ClosePeopleWidgetFeed.publishFromCache() },
        openSheet: @escaping @MainActor (String) -> ProfileCircleViewModel? = { ProfileCircleModels.open(for: $0) }
    ) {
        self.directory = directory
        self.viewerId = viewerId
        self.forgetFriend = forgetFriend
        self.refreshClosePeople = refreshClosePeople
        self.openSheet = openSheet
        subscription = gestures.relay(through: OrderedEventLane()) { [weak self] gesture in await self?.receive(gesture) }
    }

    nonisolated deinit {}

    /// L'écoute commence à la première lecture de `shared` ; la rappeler ne change rien.
    func start() {}

    func receive(_ gesture: OwnRelationGesture) async {
        switch gesture {
        case .lowered(let event): await receive(lowered: event)
        case .blocked(let userId): await receive(blocked: userId)
        case .unblocked(let userId): await receive(unblocked: userId)
        }
        applied.send(gesture)
    }

    private func receive(lowered event: RelationLevelLoweredEvent) async {
        directory.lower(event.userId, to: event.effectiveLevel)
        await changeLink(of: event.userId, staysFresh: false) { link in
            event.effectiveLevel < .acquaintance ? nil : link.lowered(by: event)
        }
        if event.effectiveLevel < .friend {
            forgetFriend(event.userId)
            await Self.dropKeptFriendship(event.userId)
        }
        await openSheet(event.userId)?.receive(lowered: event)
    }

    /// Un lien ne se liste plus entre deux personnes dont l'une a bloqué l'autre. La charge ne nomme pas la personne : la
    /// liste des blocages se relit à son ouverture.
    private func receive(blocked userId: String) async {
        directory.lower(userId, to: .public)
        await changeLink(of: userId, staysFresh: true) { _ in nil }
        let store = await CacheCoordinator.shared.blockedUsers
        guard let kept = await store.loadIgnoringExpiry(for: BlockedViewModel.cacheKey)?.items,
              !kept.contains(where: { $0.id == userId }) else { return }
        await bestEffort("ownRelationGestures.blocked.save", category: .cache) {
            try await store.saveAsStale(kept, for: BlockedViewModel.cacheKey)
        }
    }

    /// Un lien d'avant le blocage peut revenir : il se relit, sauf s'il est déjà là.
    private func receive(unblocked userId: String) async {
        await CacheCoordinator.shared.blockedUsers.update(for: BlockedViewModel.cacheKey) { $0.filter { $0.id != userId } }
        guard directory.levels.level(for: userId) == nil else { return }
        await directory.revalidate(viewerId: viewerId())
    }

    /// La copie sur disque reste lisible hors ligne : elle se corrige, elle ne s'efface pas.
    private func changeLink(
        of userId: String, staysFresh: Bool, _ change: @escaping @Sendable (RelationLink) -> RelationLink?
    ) async {
        let store = await CirclesLinkStore.live()
        guard let kept = await store.loadIgnoringExpiry(for: CirclesViewModel.cacheKey)?.items,
              let before = kept.first(where: { $0.userId == userId }) else { return }
        let after = change(before)
        guard after != before else { return }
        let next = kept.compactMap { $0.userId == userId ? after : $0 }
        await bestEffort("ownRelationGestures.links.save", category: .cache) {
            if staysFresh {
                try await store.savePreservingFreshness(next, for: CirclesViewModel.cacheKey)
            } else {
                try await store.saveAsStale(next, for: CirclesViewModel.cacheKey)
            }
        }
        if before.effectiveLevel >= ClosePeopleWidgetProjection.minimumLevel { await refreshClosePeople() }
    }

    private static func forgetLiveFriend(_ userId: String) {
        if FriendshipCache.shared.isFriend(userId) { FriendshipCache.shared.didRemoveFriend(userId) }
        PresenceManager.shared.forget(userId)
    }

    /// L'amitié défaite quitte aussi ce que le prochain lancement repeindra : la liste et les demandes acceptées.
    private static func dropKeptFriendship(_ userId: String) async {
        await CacheCoordinator.shared.friends.update(for: FriendshipCache.PersistenceKeys.friendsList) { friends in
            friends.filter { $0.id != userId }
        }
        let requests = await CacheCoordinator.shared.friendRequests
        for key in [FriendshipCache.PersistenceKeys.receivedRequests, FriendshipCache.PersistenceKeys.sentRequests] {
            await requests.update(for: key) { kept in
                kept.filter { $0.status != "accepted" || ($0.senderId != userId && $0.receiverId != userId) }
            }
        }
    }
}
