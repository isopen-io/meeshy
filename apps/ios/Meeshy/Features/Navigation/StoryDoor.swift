import Foundation
import MeeshySDK

/// Ce que la porte d'une story demande au tray : où vit une story, la
/// charger si le tray l'ignore, et y poser sa version servie.
@MainActor
protocol StoryTrayResolving: AnyObject {
    func groupId(forStoryId storyId: String) -> String?
    func ensureStoryLoaded(postId: String) async -> Bool
    func insertOrMergeStoryGroups(_ groups: [StoryGroup], replacingExisting: Bool)
    var storyGroups: [StoryGroup] { get }
}

extension StoryTrayResolving {
    /// La story telle que le tray la tient — l'état optimiste d'un geste compris.
    func trayStory(withId storyId: String) -> StoryItem? {
        storyGroups.lazy.flatMap(\.stories).first { $0.id == storyId }
    }
}

extension StoryViewModel: StoryTrayResolving {
    func groupId(forStoryId storyId: String) -> String? {
        groupIndex(forStoryId: storyId).map { storyGroups[$0].id }
    }
}

/// **La seule porte d'une story nommée, pour toutes les entrées** (#7807, #7808).
///
/// Le correctif #4903 vivait dans la racine iPhone seulement : l'iPad ouvrait
/// le groupe sans `postId` (donc sur une AUTRE story du groupe) et tombait sur
/// le détail du post dès que le tray ignorait la story ; un lien tapé dans
/// l'app ouvrait toujours le détail. Chaque racine ne fournit plus que SA
/// façon d'ouvrir un détail.
///
/// - Le `postId` VOYAGE jusqu'au lecteur (`targetingStory`) : il a servi à
///   trouver le groupe, il doit encore désigner la story.
/// - **Absent du tray ne veut pas dire absent** : un lien reçu désigne presque
///   toujours une story que ce cache ignore. `ensureStoryLoaded` est
///   cache-first et écarte les stories mortes ; le détail du post reste le
///   repli pour une story réellement expirée ou supprimée.
/// - **Présente dans le tray ne veut pas dire à jour** (#22630) : le tray est
///   un cache, et ni une carte reçue en conversation ni un j'aime posé depuis
///   cette carte ne le rafraîchissent. La story s'ouvre tout de suite sur ce
///   que le tray tient, puis sa version servie — compteur de j'aime, mon j'aime,
///   vues — remplace l'item en silence, comme le delta-sync.
/// - **Un j'aime en file hors ligne n'est pas défait** (#22635) : la
///   relecture a lieu quand même — compteurs et vues viennent du serveur — et
///   seul MON j'aime reste celui que la file attend d'envoyer
///   (`StoryPendingLike.reconciled`).
@MainActor
struct StoryDoor {
    let tray: StoryTrayResolving
    let viewer: StoryViewerCoordinating
    let reread: StoryServedReread

    init(tray: StoryTrayResolving,
         viewer: StoryViewerCoordinating,
         stories: StoryServiceProviding = StoryService.shared,
         myId: @escaping @MainActor () -> String? = { AuthManager.shared.currentUser?.id },
         pendingLike: @escaping @MainActor (String) async -> StoryQueuedLike? = StoryPendingLike.inOutbox) {
        self.tray = tray
        self.viewer = viewer
        self.reread = StoryServedReread(tray: tray, stories: stories, myId: myId, pendingLike: pendingLike)
    }

    func open(postId: String, showPostDetail: () -> Void) async {
        if let groupId = tray.groupId(forStoryId: postId) {
            viewer.present(.targetingStory(postId: postId, inGroup: groupId))
            await reread.reread(postId: postId)
            return
        }
        guard await tray.ensureStoryLoaded(postId: postId),
              let groupId = tray.groupId(forStoryId: postId) else {
            showPostDetail()
            return
        }
        viewer.present(.targetingStory(postId: postId, inGroup: groupId))
    }
}

/// **La relecture silencieuse d'une story que le lecteur montre** (#22630,
/// #22635) : sa version servie — compteurs, vues, mon j'aime — remplace
/// l'item du tray, comme le delta-sync. Une panne ne touche rien : la story
/// reste celle que le lecteur montre déjà. Un j'aime encore en file garde son
/// sens local par-dessus la version servie, sans priver la story du reste.
///
/// Partagée par `StoryDoor` (une story nommée) et `StoryViewerContainer` (un
/// auteur ouvert par son anneau ou son profil).
@MainActor
struct StoryServedReread {
    let tray: StoryTrayResolving
    let stories: StoryServiceProviding
    let myId: @MainActor () -> String?
    let pendingLike: @MainActor (String) async -> StoryQueuedLike?

    init(tray: StoryTrayResolving,
         stories: StoryServiceProviding = StoryService.shared,
         myId: @escaping @MainActor () -> String? = { AuthManager.shared.currentUser?.id },
         pendingLike: @escaping @MainActor (String) async -> StoryQueuedLike? = StoryPendingLike.inOutbox) {
        self.tray = tray
        self.stories = stories
        self.myId = myId
        self.pendingLike = pendingLike
    }

    func reread(postId: String) async {
        guard let post = try? await stories.fetchPost(id: postId) else { return }
        let served = StoryTrayRules.openableGroups(of: post, myId: myId())
        guard !served.isEmpty else { return }
        let groups = await keepingQueuedLike(of: postId, in: served)
        tray.insertOrMergeStoryGroups(groups, replacingExisting: true)
    }

    private func keepingQueuedLike(of postId: String, in groups: [StoryGroup]) async -> [StoryGroup] {
        guard let queued = await pendingLike(postId) else { return groups }
        let local = tray.trayStory(withId: postId)
        return groups.map { group in
            group.with(stories: group.stories.map { story in
                story.id == postId ? StoryPendingLike.reconciled(served: story, local: local, queued: queued) : story
            })
        }
    }
}

/// Le dernier geste de j'aime d'une story encore en route dans la file durable
/// (`toggleLikePost`) : son sens, et l'emoji qu'il porte — une réaction de
/// story n'est pas toujours un cœur.
nonisolated struct StoryQueuedLike: Equatable, Sendable {
    let liked: Bool
    let emoji: String?
}

/// Le j'aime d'une story encore dans la file durable — et ce qu'il garde d'une
/// version servie qui ne l'a pas encore reçu.
enum StoryPendingLike {
    nonisolated static let defaultReaction = "❤️"

    /// `nil` : aucun geste en route ; sinon le dernier geste.
    static func inOutbox(_ storyId: String) async -> StoryQueuedLike? {
        guard let row = await DependencyContainer.shared.feedPersistence.pendingLikes()[storyId] else { return nil }
        return StoryQueuedLike(liked: row.liked, emoji: row.emoji)
    }

    /// Compteurs et vues servis ; MES réactions selon le geste en file, et le
    /// compteur servi corrigé de ce que le serveur n'a pas encore reçu.
    nonisolated static func reconciled(served: StoryItem, local: StoryItem?, queued: StoryQueuedLike) -> StoryItem {
        let servedMine = served.currentUserReactions ?? []
        let wanted = queued.emoji.map { [$0] } ?? (local?.currentUserReactions ?? [])
        let mine = queued.liked ? kept(servedMine, wanted) : []
        let added = mine.filter { !servedMine.contains($0) }.count
        let removed = servedMine.filter { !mine.contains($0) }.count
        var item = served
        item.currentUserReactions = mine
        item.reactionCount = max(0, served.reactionCount + added - removed)
        return item
    }

    nonisolated private static func kept(_ served: [String], _ wanted: [String]) -> [String] {
        let union = served + wanted.filter { !served.contains($0) }
        return union.isEmpty ? [defaultReaction] : union
    }
}
