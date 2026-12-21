import XCTest
@testable import Meeshy
import MeeshySDK

/// #22630 — toucher une story ou un réel repartagé l'ouvre dans SON moteur, à
/// SON index (`StoryDoor` / `ReelDoor` par `openContentFlow`), jamais dans la
/// page de détail d'un post. Un post repartagé garde le détail.
@MainActor
final class RepostedContentRouteTests: XCTestCase {

    private static func repost(id: String, type: String?) -> RepostContent {
        RepostContent(id: id, author: "Amani", authorId: "u1", content: "", type: type)
    }

    func test_repostedReel_opensTheReelsOnThatReel() {
        XCTAssertEqual(RepostedContentRoute.flow(of: Self.repost(id: "r1", type: "REEL"), tappedId: "r1"),
                       .reels(postId: "r1"))
    }

    func test_repostedStory_opensTheStoryReaderOnThatStory() {
        XCTAssertEqual(RepostedContentRoute.flow(of: Self.repost(id: "s1", type: "story"), tappedId: "s1"),
                       .stories(postId: "s1"))
    }

    func test_repostedPostOrUnknownKind_keepsThePostDetail() {
        XCTAssertNil(RepostedContentRoute.flow(of: Self.repost(id: "p1", type: "POST"), tappedId: "p1"))
        XCTAssertNil(RepostedContentRoute.flow(of: Self.repost(id: "p2", type: nil), tappedId: "p2"))
        XCTAssertNil(RepostedContentRoute.flow(of: nil, tappedId: "p3"))
    }

    func test_aTapOnAnotherIdThanTheRepost_keepsThePostDetail() {
        XCTAssertNil(RepostedContentRoute.flow(of: Self.repost(id: "r1", type: "REEL"), tappedId: "other"))
    }

    /// Les trois hôtes du fil et du profil passent par la même porte, et la
    /// surface d'une story repartagée a enfin un toucher (elle s'annonçait
    /// bouton à VoiceOver sans rien faire).
    func test_repostTapHosts_goThroughOpenReposted() throws {
        let hosts = [
            "Meeshy/Features/Main/Views/RootViewComponents.swift",
            "Meeshy/Features/Main/Views/FeedPostRow.swift",
            "Meeshy/Features/Profile/Views/ProfileUserPostsList.swift",
        ]
        for path in hosts {
            let source = AppSourceGuard.stripComments(try AppSourceGuard.unit(path))
            let tap = try XCTUnwrap(source.range(of: "onTapRepost:"), path)
            let tail = String(source[tap.upperBound...].prefix(160))
            XCTAssertTrue(tail.contains("openReposted"), path)
            XCTAssertFalse(tail.contains("openPostDetail(id:"), path)
        }
        let detail = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/PostDetailView+RepostEmbed.swift"))
        XCTAssertFalse(detail.contains("postDetail(repost.id)"), "l'original repartagé s'ouvre dans son moteur")
        XCTAssertEqual(detail.components(separatedBy: "openReposted(id: repost.id, of: repost").count - 1, 2)
        let card = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/FeedPostCard.swift"))
        let story = try XCTUnwrap(card.range(of: "StoryRepostSurface("))
        XCTAssertTrue(String(card[story.upperBound...].prefix(260)).contains("onTap:"))
    }
}
