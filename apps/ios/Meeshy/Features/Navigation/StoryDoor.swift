import Foundation
import MeeshySDK

/// Ce que la porte d'une story demande au tray : où vit une story, la
/// charger si le tray l'ignore, et y poser sa version servie.
@MainActor
protocol StoryTrayResolving: AnyObject {
    func groupId(forStoryId storyId: String) -> String?
    func ensureStoryLoaded(postId: String) async -> Bool
    func insertOrMergeStoryGroups(_ groups: [StoryGroup], replacingExisting: Bool)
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
/// - **Un j'aime en file hors ligne n'est pas défait** : tant que l'outbox
///   tient un j'aime en attente pour cette story, la relecture est sautée —
///   le tray garde l'état optimiste que le geste a posé.
@MainActor
struct StoryDoor {
    let tray: StoryTrayResolving
    let viewer: StoryViewerCoordinating
    let stories: StoryServiceProviding
    let myId: @MainActor () -> String?
    let likeIsPending: @MainActor (String) async -> Bool

    init(tray: StoryTrayResolving,
         viewer: StoryViewerCoordinating,
         stories: StoryServiceProviding = StoryService.shared,
         myId: @escaping @MainActor () -> String? = { AuthManager.shared.currentUser?.id },
         likeIsPending: @escaping @MainActor (String) async -> Bool = StoryDoor.likeIsPendingInOutbox) {
        self.tray = tray
        self.viewer = viewer
        self.stories = stories
        self.myId = myId
        self.likeIsPending = likeIsPending
    }

    static func likeIsPendingInOutbox(_ id: String) async -> Bool {
        let pending = await DependencyContainer.shared.feedPersistence.pendingLikeFlags()
        return pending[id] != nil
    }

    func open(postId: String, showPostDetail: () -> Void) async {
        if let groupId = tray.groupId(forStoryId: postId) {
            viewer.present(.targetingStory(postId: postId, inGroup: groupId))
            await revalidate(postId: postId)
            return
        }
        guard await tray.ensureStoryLoaded(postId: postId),
              let groupId = tray.groupId(forStoryId: postId) else {
            showPostDetail()
            return
        }
        viewer.present(.targetingStory(postId: postId, inGroup: groupId))
    }

    /// La version servie de la story remplace celle du tray. Une panne ne
    /// touche rien : la story reste celle que le lecteur montre déjà.
    private func revalidate(postId: String) async {
        guard await !likeIsPending(postId) else { return }
        guard let post = try? await stories.fetchPost(id: postId) else { return }
        let groups = StoryTrayRules.openableGroups(of: post, myId: myId())
        guard !groups.isEmpty else { return }
        tray.insertOrMergeStoryGroups(groups, replacingExisting: true)
    }
}
