import Foundation
import MeeshySDK

/// **Le contenu repartagé s'ouvre dans SON moteur** (#22630).
///
/// Le toucher d'un réel ou d'une story repartagés poussait la page de détail
/// d'un post : un réel s'y lisait hors du lecteur immersif, une story hors de
/// son lecteur — sans sa file, sans son index. Un réel ouvre les réels sur lui
/// (`ReelDoor`), une story le lecteur sur elle (`StoryDoor`) ; un post garde
/// son détail. `nil` ⇒ le détail du post.
enum RepostedContentRoute {
    static func flow(of repost: RepostContent?, tappedId: String) -> ContentCardFlow? {
        guard let repost, repost.id == tappedId else { return nil }
        if repost.isReel { return .reels(postId: tappedId) }
        guard (repost.type ?? "").uppercased() == "STORY" else { return nil }
        return .stories(postId: tappedId)
    }
}

extension Router {
    /// Le toucher d'un contenu repartagé : son moteur, sinon le détail.
    func openReposted(id repostId: String, of repost: RepostContent?, from origin: OpenOrigin) {
        guard let flow = RepostedContentRoute.flow(of: repost, tappedId: repostId) else {
            openPostDetail(id: repostId, from: origin)
            return
        }
        ContentOpenReporter.shared.open(repostId, from: origin)
        openContentFlow(flow)
    }
}

