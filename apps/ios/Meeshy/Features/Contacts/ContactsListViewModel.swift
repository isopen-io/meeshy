import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

@MainActor
final class ContactsListViewModel: ObservableObject {
    @Published var friends: [FriendRequestUser] = []
    @Published var loadState: LoadState = .idle
    @Published var searchQuery: String = ""

    private let friendService: FriendServiceProviding
    private let currentUserId: String
    private let friendshipCache: FriendshipCache
    private var cacheVersionSubscription: AnyCancellable?
    private var lastObservedFriendIds: Set<String> = []
    private var reconcileTask: Task<Void, Never>?
    private var profileRepaintSubscription: AnyCancellable?
    private let cacheKey = FriendshipCache.PersistenceKeys.friendsList
    /// Borne de sécurité : au-delà, on cesse de paginer plutôt que de suivre
    /// indéfiniment un `hasMore` qui ne retomberait jamais. Même sémantique
    /// et même valeur que `ForwardPickerViewModel.friendsFetchCap`.
    private static let friendsFetchCap = 500

    /// Mes amis, ou ceux qui répondent à la recherche quand elle compte deux caractères ou plus.
    /// La présence se lit sur chaque ligne ; elle ne filtre plus la liste.
    var filteredFriends: [FriendRequestUser] {
        MyFriendsSections.matching(friends, query: searchQuery)
    }

    init(
        friendService: FriendServiceProviding = FriendService.shared,
        currentUserId: String = AuthManager.shared.currentUser?.id ?? "",
        friendshipCache: FriendshipCache = .shared,
        profileUpdates: AnyPublisher<UserUpdatedEvent, Never> = MessageSocketManager.shared.userUpdated.eraseToAnyPublisher()
    ) {
        self.friendService = friendService
        self.currentUserId = currentUserId
        self.friendshipCache = friendshipCache
        observeFriendshipCache()
        observeProfileUpdates(profileUpdates)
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

    /// Renomme un ami pour le lecteur seul (#21418). Une saisie vide, ou égale à son nom de
    /// profil, vide le nom personnel : la ligne suit de nouveau le profil.
    /// La ligne change tout de suite ; le réseau confirme, ou elle revient à ce qu'elle était.
    /// - Returns: `false` quand le serveur a refusé et que la ligne est revenue en arrière.
    @discardableResult
    func renameFriend(userId: String, to input: String) async -> Bool {
        guard let friend = friends.first(where: { $0.id == userId }) else { return true }
        let previous = friend.contactName
        let requested: String? = ContactDisplayName.normalized(input).flatMap { $0 == friend.name ? nil : $0 }
        guard requested != ContactDisplayName.normalized(previous ?? "") else { return true }

        applyContactName(requested, to: userId)
        do {
            let served = try await friendService.setContactName(userId: userId, name: requested)
            if served != requested { applyContactName(served, to: userId) }
            return true
        } catch {
            applyContactName(previous, to: userId)
            return false
        }
    }

    private func applyContactName(_ name: String?, to userId: String) {
        guard let index = friends.firstIndex(where: { $0.id == userId }) else { return }
        friends[index] = friends[index].withContactName(name)
        persistFriends()
    }
}

// MARK: - Les sections de « Mes amis »

/// Une section de « Mes amis » (V2 de la planche des vues complexes), dans l'ordre de la liste.
nonisolated enum MyFriendsSection: String, CaseIterable, Sendable {
    case onMeeshy = "on-meeshy"
    case phonebookOnMeeshy = "phonebook-on-meeshy"
    case toInvite = "to-invite"

    /// Le titre de la section, et le libellé de sa puce.
    var title: String {
        switch self {
        case .onMeeshy:
            return String(localized: "contacts.section.on-meeshy", defaultValue: "Sur Meeshy", bundle: .main)
        case .phonebookOnMeeshy:
            return String(localized: "contacts.section.phonebook-on-meeshy", defaultValue: "Carnet sur Meeshy", bundle: .main)
        case .toInvite:
            return String(localized: "contacts.section.to-invite", defaultValue: "À inviter", bundle: .main)
        }
    }
}

/// Ce que « Mes amis » montre, section par section : « Sur Meeshy » (mes amis), « Carnet sur Meeshy »
/// (les contacts du carnet qui ont un compte et ne sont pas encore mes amis), « À inviter » (les autres).
///
/// La règle est pure. À partir de deux caractères, la recherche porte sur toute la vue : chaque section
/// ne garde que ce qui répond.
nonisolated struct MyFriendsSections: Equatable {
    /// Sous ce nombre de caractères, la saisie n'est pas une recherche.
    static let minimumQueryLength = 2

    let friends: [FriendRequestUser]
    let phonebookOnMeeshy: [DirectoryContact]
    let toInvite: [DirectoryContact]

    static func resolve(friends: [FriendRequestUser], phonebook: [DirectoryContact], query: String) -> MyFriendsSections {
        let friendIds = Set(friends.map(\.id))
        let needle = normalized(query)
        let contacts = needle.map { text in phonebook.filter { PhonebookViewModel.matches($0, query: text) } } ?? phonebook
        return MyFriendsSections(
            friends: matching(friends, query: query),
            phonebookOnMeeshy: contacts.filter { contact in
                guard contact.isOnMeeshy else { return false }
                return contact.matchedUser.map { !friendIds.contains($0.id) } ?? true
            },
            toInvite: contacts.filter { !$0.isOnMeeshy }
        )
    }

    /// Les amis qui répondent à la recherche, ou tous sous deux caractères.
    static func matching(_ friends: [FriendRequestUser], query: String) -> [FriendRequestUser] {
        guard let needle = normalized(query) else { return friends }
        return friends.filter {
            $0.username.lowercased().contains(needle)
                || $0.name.lowercased().contains(needle)
                || $0.shownName.lowercased().contains(needle)
        }
    }

    /// La recherche est active : deux caractères ou plus, sans les blancs.
    static func isSearching(_ query: String) -> Bool {
        normalized(query) != nil
    }

    private static func normalized(_ query: String) -> String? {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return trimmed.count >= minimumQueryLength ? trimmed : nil
    }

    /// Les sections non vides, dans l'ordre de la liste : ce sont les puces du rail.
    var filled: [MyFriendsSection] {
        MyFriendsSection.allCases.filter { count(of: $0) > 0 }
    }

    var isEmpty: Bool { filled.isEmpty }

    /// Le compte du titre de section, et donc de sa puce.
    func count(of section: MyFriendsSection) -> Int {
        switch section {
        case .onMeeshy: return friends.count
        case .phonebookOnMeeshy: return phonebookOnMeeshy.count
        case .toInvite: return toInvite.count
        }
    }
}
