import Foundation
import MeeshySDK

/// QUI SONT MES AMIS, lu une fois pour toutes les surfaces (#26653).
///
/// « Mes amis », la nouvelle conversation, la liste `@` et la feuille « ajouter à l'appel » parcouraient chacune les
/// demandes acceptées, page par page, à la même ouverture. Elles partagent ici le parcours EN VOL, et `.shared` range
/// sa réponse dans le cache que toutes lisent d'abord (`FriendshipCache.PersistenceKeys.friendsList`).
///
/// Rien ne se garde en mémoire après la réponse : le cache sur disque tient ce rôle, avec sa propre péremption. Une
/// amitié qui change pendant la lecture (`FriendshipCache.version`), ou un autre compte, en relance une ; une amitié
/// défaite pendant elle, ici ou sur un autre de mes appareils, n'y revient pas.
@MainActor
final class AcceptedFriendsReader {
    nonisolated deinit {}

    static let shared = AcceptedFriendsReader(
        friendService: FriendService.shared, save: AcceptedFriendsReader.saveCache,
        isSignedIn: { AuthManager.shared.currentUser?.id == $0 }
    )

    /// La limite de page de la passerelle.
    static let pageSize = 100
    /// Au-delà, on cesse de paginer plutôt que de suivre un `hasMore` qui ne retomberait jamais.
    static let cap = 500

    private let friendService: FriendServiceProviding
    private let save: @MainActor @Sendable ([FriendRequestUser]) async -> Void
    private let friendshipVersion: @MainActor () -> Int
    private let friendIds: @MainActor () -> Set<String>
    private let isSignedIn: @MainActor (_ userId: String) -> Bool
    private let read = SharedRead<[FriendRequestUser]>(freshness: 0)
    private var latestScope = ""

    init(
        friendService: FriendServiceProviding,
        save: @escaping @MainActor @Sendable ([FriendRequestUser]) async -> Void = { _ in },
        friendshipVersion: @escaping @MainActor () -> Int = { FriendshipCache.shared.version },
        friendIds: @escaping @MainActor () -> Set<String> = { FriendshipCache.shared.friendIds },
        isSignedIn: @escaping @MainActor (_ userId: String) -> Bool = { _ in true }
    ) {
        self.friendService = friendService
        self.save = save
        self.friendshipVersion = friendshipVersion
        self.friendIds = friendIds
        self.isSignedIn = isSignedIn
    }

    /// Le lecteur commun pour le service de l'app ; le sien pour un autre service (un témoin), qui n'écrit nulle part.
    static func reader(for service: FriendServiceProviding) -> AcceptedFriendsReader {
        service is FriendService ? shared : AcceptedFriendsReader(friendService: service)
    }

    func friends(currentUserId: String) async throws -> [FriendRequestUser] {
        let service = friendService
        let scope = "\(currentUserId)#\(friendshipVersion())"
        latestScope = scope
        let friendIds = self.friendIds
        return try await read.value(scope: scope) { [weak self] in
            let before = await friendIds()
            let served = try await Self.walk(service, currentUserId: currentUserId)
            let left = before.subtracting(await friendIds())
            let friends = served.filter { !left.contains($0.id) }
            await self?.keep(friends, of: currentUserId, scope: scope)
            return friends
        }
    }

    /// Une réponse partie avant une amitié plus récente, ou d'un compte quitté, n'écrase pas le cache.
    private func keep(_ friends: [FriendRequestUser], of userId: String, scope: String) async {
        guard scope == latestScope, isSignedIn(userId) else { return }
        await save(friends)
    }

    /// Les demandes acceptées dans les DEUX sens : `/friend-requests/received` ne rend que les demandes en attente, une
    /// relation que j'ai acceptée n'y paraît pas.
    private static func walk(_ service: FriendServiceProviding, currentUserId: String) async throws -> [FriendRequestUser] {
        var collected: [FriendRequest] = []
        var cursor: String?
        while collected.count < cap {
            let page = try await service.friendRequests(
                direction: .any, status: "accepted", q: nil, cursor: cursor, limit: pageSize
            )
            collected.append(contentsOf: page.data)
            let more = page.pagination?.hasMore ?? (page.data.count == pageSize)
            cursor = page.pagination?.nextCursor
            // Sans curseur, redemander la même page tournerait en rond jusqu'au plafond.
            if !more || page.data.isEmpty || cursor == nil { break }
        }
        return FriendListAggregator.aggregate(received: collected, currentUserId: currentUserId)
    }

    // MARK: - Le cache commun

    static func loadCache() async -> CacheResult<[FriendRequestUser]> {
        await CacheCoordinator.shared.friends.load(for: FriendshipCache.PersistenceKeys.friendsList)
    }

    static func saveCache(_ friends: [FriendRequestUser]) async {
        await bestEffort("acceptedFriendsReader.friends.save", category: .cache) {
            try await CacheCoordinator.shared.friends.save(friends, for: FriendshipCache.PersistenceKeys.friendsList)
        }
    }
}
