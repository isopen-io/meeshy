import Foundation
import MeeshySDK
import MeeshyUI

/// **Toucher la carte ouvre le FLUX, jamais le détail** (#21306, parapluie
/// #21305) : un contenu se relit là où il vit, entouré des autres.
enum ContentCardFlow: Equatable {
    /// Le Feed, positionné sur ce post.
    case feed(postId: String)
    /// Le flux des réels, sur ce réel.
    case reels(postId: String)
    /// Le groupe de stories qui porte cette story.
    case stories(postId: String)
    /// Le flux des humeurs, sur celle-ci.
    case moods(postId: String)

    static func destination(kind: PostType, postId: String) -> ContentCardFlow {
        switch kind {
        case .post: return .feed(postId: postId)
        case .reel: return .reels(postId: postId)
        case .story: return .stories(postId: postId)
        case .status: return .moods(postId: postId)
        }
    }
}

/// **Le Feed positionné sur un post** : le post visé prend place dans le fil
/// s'il n'y est pas encore — en tête, là où le lecteur arrive —, sans jamais
/// être doublé ni déplacer ceux qui y sont.
enum FeedFocus {
    static func placing(_ post: FeedPost, in posts: [FeedPost]) -> [FeedPost] {
        guard !posts.contains(where: { $0.id == post.id }) else { return posts }
        return [post] + posts
    }
}

/// Le post que le Feed doit montrer : celui du fil s'il y est déjà, sinon le
/// cache puis le réseau (`ReelNotificationOpener`, une requête, cache d'abord).
@MainActor
enum FeedFocusLoader {
    static func post(_ postId: String, among posts: [FeedPost],
                     opener: ReelNotificationOpener = .live) async -> FeedPost? {
        if let present = posts.first(where: { $0.id == postId }) { return present }
        switch await opener.destination(for: postId) {
        case .reel(let post), .postDetail(let post): return post
        case .failure: return nil
        }
    }
}

/// **La porte d'ouverture d'une carte, une pour toutes ses tailles** : la carte
/// de bulle et la mini-carte d'une légende ouvrent le même flux, et le clic
/// d'un lien suivi se compte de la même façon.
extension ContentLinkCardViewModel {
    func openFlow(using router: RouterCommands) {
        guard let flow else { return }
        HapticFeedback.light()
        if let token = trackedToken {
            Task { await TrackedLinkService.shared.recordClick(token: token) }
        }
        router.openContentFlow(flow)
    }
}
