import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

@MainActor
final class ContactsListViewModel: ObservableObject {
    @Published var friends: [FriendRequestUser] = [] {
        didSet {
            onlineCount = friends.filter { $0.isOnline == true }.count
            contactNames.adopt(friends)
        }
    }
    /// Compte des amis `isOnline` pour la puce « En ligne » — dérivé une fois par
    /// changement de liste, pas à chaque rendu de la barre de filtres.
    @Published private(set) var onlineCount = 0
    @Published var loadState: LoadState = .idle
    @Published var activeFilter: ContactFilter = .all
    @Published var searchQuery: String = ""

    private let friendService: FriendServiceProviding
    private let currentUserId: String
    private let friendshipCache: FriendshipCache
    private var cacheVersionSubscription: AnyCancellable?
    private var lastObservedFriendIds: Set<String> = []
    private var reconcileTask: Task<Void, Never>?
    private var profileRepaintSubscription: AnyCancellable?
    private let contactNames: ContactNameBook
    private var contactNameSubscription: AnyCancellable?
    private let cacheKey = FriendshipCache.PersistenceKeys.friendsList
    /// Borne de sécurité : au-delà, on cesse de paginer plutôt que de suivre
    /// indéfiniment un `hasMore` qui ne retomberait jamais. Même sémantique
    /// et même valeur que `ForwardPickerViewModel.friendsFetchCap`.
    private static let friendsFetchCap = 500

    var filteredFriends: [FriendRequestUser] {
        var result = friends

        switch activeFilter {
        case .online:
            result = result.filter { $0.isOnline == true }
        case .offline:
            result = result.filter { $0.isOnline != true }
        case .all, .phonebook, .affiliates:
            break
        }

        if !searchQuery.isEmpty {
            let query = searchQuery.lowercased()
            result = result.filter {
                $0.username.lowercased().contains(query) ||
                $0.name.lowercased().contains(query) ||
                $0.shownName.lowercased().contains(query)
            }
        }

        return result
    }

    init(
        friendService: FriendServiceProviding = FriendService.shared,
        currentUserId: String = AuthManager.shared.currentUser?.id ?? "",
        friendshipCache: FriendshipCache = .shared,
        profileUpdates: AnyPublisher<UserUpdatedEvent, Never> = MessageSocketManager.shared.userUpdated.eraseToAnyPublisher(),
        contactNames: ContactNameBook? = nil
    ) {
        self.friendService = friendService
        self.currentUserId = currentUserId
        self.friendshipCache = friendshipCache
        self.contactNames = contactNames ?? .shared
        observeFriendshipCache()
        observeProfileUpdates(profileUpdates)
        observeContactNames()
    }

    /// Un ami renommé — d'ici ou depuis sa fiche — l'est sur sa ligne dans le même tour (#21418).
    private func observeContactNames() {
        contactNameSubscription = contactNames.renames
            .sink { [weak self] change in self?.applyContactName(change.name, to: change.userId) }
    }

    /// #9307 — un ami renommé ou repeint l'est ici sans relecture. Le cache
    /// persistant suit par `ConversationSyncEngine` ; seule la liste à l'écran
    /// se repeint, et seulement quand une ligne change.
    private func observeProfileUpdates(_ updates: AnyPublisher<UserUpdatedEvent, Never>) {
        profileRepaintSubscription = updates
            .receive(on: DispatchQueue.main)
            .sink { [weak self] event in
                guard let self, let repainted = self.friends.repaintedElements(by: event.repainted) else { return }
                self.friends = repainted
            }
    }

    nonisolated deinit {
        reconcileTask?.cancel()
    }

    // MARK: - Cache Observation

    /// Reconcile the local `friends` list whenever the friendship cache
    /// mutates from anywhere in the app (Requests tab accepting, profile
    /// sheet accepting, push notifications eventually).
    ///
    /// Removals are applied locally without a network call. Additions
    /// trigger a silent SWR fetch — we don't have the user record (name,
    /// avatar, presence) until the gateway returns it.
    private func observeFriendshipCache() {
        lastObservedFriendIds = friendshipCache.friendIds
        cacheVersionSubscription = friendshipCache.$version
            .dropFirst()
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.reconcileWithCache() }
    }

    private func reconcileWithCache() {
        let cacheIds = friendshipCache.friendIds
        guard cacheIds != lastObservedFriendIds else { return }
        let previous = lastObservedFriendIds
        lastObservedFriendIds = cacheIds

        let removed = previous.subtracting(cacheIds)
        if !removed.isEmpty {
            friends.removeAll { removed.contains($0.id) }
            persistFriends()
        }

        let added = cacheIds.subtracting(previous)
        if !added.isEmpty {
            // We only have the userId at this point — the FriendRequestUser
            // record lives on the gateway. Trigger a silent refetch so the
            // new contact appears with its full details. Reusing the SWR
            // fetcher keeps the cache layer consistent.
            reconcileTask?.cancel()
            reconcileTask = Task { [weak self] in
                await self?.fetchFriendsFromNetwork()
            }
        }
    }

    private func persistFriends() {
        let snapshot = friends
        Task { await bestEffort("contactsListViewModel.friends.save", category: .cache) { try await CacheCoordinator.shared.friends.save(snapshot, for: cacheKey) } }
    }

    // MARK: - Load Friends

    func loadFriends(forceNetwork: Bool = false) async {
        // Pull-to-refresh : le geste explicite veut le réseau, pas le
        // raccourci cache `.fresh` qui rendrait le refresh silencieusement
        // inopérant.
        if forceNetwork {
            await fetchFriendsFromNetwork()
            return
        }
        let cached = await CacheCoordinator.shared.friends.load(for: cacheKey)

        switch cached {
        case .fresh(let data, _):
            friends = data
            loadState = .loaded
            // Even when GRDB reports `.fresh`, we may have an in-memory
            // FriendshipCache that's *ahead* of the persistent store (the
            // user accepted a request elsewhere, the friendship cache flipped,
            // but no consumer has refetched yet). If the two views disagree,
            // force a background revalidate so the GRDB cache and `friends`
            // list converge on the gateway's truth.
            if cacheLagsBehindFriendship(data: data) {
                Task { [weak self] in
                    await self?.fetchFriendsFromNetwork()
                }
            }
            return

        case .stale(let data, _):
            friends = data
            loadState = .loaded
            Task { [weak self] in
                await self?.fetchFriendsFromNetwork()
            }
            return

        case .expired, .empty:
            loadState = friends.isEmpty ? .loading : .loaded
        }

        await fetchFriendsFromNetwork()
    }

    /// True when the in-memory FriendshipCache and the loaded GRDB list
    /// disagree on the friend set — that's the signature of a cross-screen
    /// mutation that happened while this ViewModel was asleep. Triggers an
    /// opportunistic revalidate to reconcile.
    private func cacheLagsBehindFriendship(data: [FriendRequestUser]) -> Bool {
        let cachedIds = Set(data.map(\.id))
        let memoryIds = friendshipCache.friendIds
        return cachedIds != memoryIds
    }

    private func fetchFriendsFromNetwork() async {
        do {
            // `/friend-requests/received` filtre `pending` en dur côté serveur :
            // une relation acceptée où je suis le RECEVEUR n'y apparaît jamais.
            // `allFriendRequests` couvre les deux sens via `/users/friend-requests`,
            // donc on pagine jusqu'à épuisement au lieu de fusionner deux endpoints.
            var collected: [FriendRequest] = []
            var cursor: String?
            let pageSize = 100
            while collected.count < Self.friendsFetchCap {
                let page = try await friendService.friendRequests(
                    direction: .any, status: "accepted", q: nil, cursor: cursor, limit: pageSize
                )
                collected.append(contentsOf: page.data)
                let more = page.pagination?.hasMore ?? (page.data.count == pageSize)
                cursor = page.pagination?.nextCursor
                // Sans curseur, redemander la même page tournerait en rond
                // jusqu'au plafond en collectant des doublons.
                if !more || page.data.isEmpty || cursor == nil { break }
            }

            friends = FriendListAggregator.aggregate(
                received: collected,
                currentUserId: currentUserId
            )

            loadState = .loaded
            lastObservedFriendIds = Set(friends.map(\.id))
            await bestEffort("contactsListViewModel.friends.save.2", category: .cache) { try await CacheCoordinator.shared.friends.save(friends, for: cacheKey) }
        } catch {
            if friends.isEmpty {
                loadState = .error("Erreur lors du chargement")
            }
        }
    }

    // MARK: - Nom personnel

    /// Renomme un ami pour le lecteur seul (#21418). Une saisie vide vide le nom personnel : la ligne suit de nouveau
    /// le profil ; une saisie qui redit le nom personnel actuel n'envoie rien.
    /// La ligne change tout de suite ; le réseau confirme, ou elle revient à ce qu'elle était.
    /// - Returns: `false` quand le serveur a refusé et que la ligne est revenue en arrière.
    @discardableResult
    func renameFriend(userId: String, to input: String) async -> Bool {
        guard friends.contains(where: { $0.id == userId }) else { return true }
        return await contactNames.rename(userId: userId, to: input)
    }

    private func applyContactName(_ name: String?, to userId: String) {
        guard let index = friends.firstIndex(where: { $0.id == userId }),
              friends[index].contactName != name else { return }
        friends[index] = friends[index].withContactName(name)
        persistFriends()
    }

    // MARK: - Actions

    func setFilter(_ filter: ContactFilter) {
        activeFilter = filter
        HapticFeedback.light()
    }
}
