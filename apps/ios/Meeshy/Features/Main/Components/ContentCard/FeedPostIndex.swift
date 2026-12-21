import Foundation
import MeeshySDK

/// Les posts que le fil tient déjà, lus SANS attendre (#19365).
///
/// Le cache du fil (`CacheCoordinator.shared.feed`) est un acteur à l'API asynchrone, rangé par clé de fil : une
/// bulle qui doit montrer sa carte dès sa première image ne peut pas l'interroger. Cet index en est le miroir mémoire,
/// rangé par post : `SharedFeedCache` y dépose ce que le fil sert, garde, corrige ou retire, et le lancement le
/// réchauffe depuis GRDB en tâche de fond.
@MainActor
protocol FeedPostIndexProviding: AnyObject {
    /// La copie du fil de ce post, pour le lecteur courant — jamais d'attente.
    func post(id: String) -> FeedPost?
}

/// Par lecteur, puis par post : la copie d'un compte ne se sert jamais à un autre compte du même appareil. Bornée
/// comme la mémoire des cartes, et vidée à la déconnexion.
@MainActor
final class FeedPostIndex: FeedPostIndexProviding {
    nonisolated deinit {}

    static let shared: FeedPostIndex = {
        let index = FeedPostIndex()
        SessionEndingHooks.shared.add { [weak index] in index?.removeAll() }
        return index
    }()

    /// La tête du fil gardée en cache (cent posts) et ce qu'on a ouvert depuis : au-delà, le plus ancien s'en va.
    static let capacity = 300

    private let viewerId: @MainActor () -> String?
    private var posts: BoundedFIFOMap<String, FeedPost>

    init(viewerId: @escaping @MainActor () -> String? = { AuthManager.shared.currentUser?.id }) {
        self.viewerId = viewerId
        self.posts = BoundedFIFOMap(capacity: Self.capacity)
    }

    func post(id: String) -> FeedPost? {
        posts[key(id)]
    }

    func record(_ feedPosts: [FeedPost]) {
        feedPosts.forEach { posts[key($0.id)] = $0 }
    }

    /// Ce que le cache du fil a servi : un fil expiré ne s'affiche pas, ses cartes non plus.
    func record(_ served: CacheResult<[FeedPost]>) {
        switch served {
        case .fresh(let feedPosts, _), .stale(let feedPosts, _):
            record(feedPosts)
        case .expired, .empty:
            break
        }
    }

    func patch(id: String, _ mutate: (inout FeedPost) -> Void) {
        let postKey = key(id)
        guard var post = posts[postKey] else { return }
        mutate(&post)
        posts[postKey] = post
    }

    func remove(id: String) {
        posts.removeValue(forKey: key(id))
    }

    func removeAll() {
        posts.removeAll()
    }

    private func key(_ postId: String) -> String {
        "\(viewerId() ?? "")|\(postId)"
    }
}
