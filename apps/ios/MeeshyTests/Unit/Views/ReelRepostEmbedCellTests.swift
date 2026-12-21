import XCTest
@testable import Meeshy
import MeeshySDK

/// WS4 reposts media + sound — pure resolvers behind the repost rendering paths.
/// RF1: the POST/STATUS repost media preview model + tap routing.
/// RF2: the reposted-reel video resolver + the cell-identity election key.
@MainActor
final class ReelRepostEmbedCellTests: XCTestCase {

    // MARK: - Factories

    private func reelRepost(id: String = "reelX", media: [FeedMedia]) -> RepostContent {
        RepostContent(id: id, author: "Marie", content: "", type: "REEL", media: media)
    }

    private func postRepost(id: String = "p0", media: [FeedMedia]) -> RepostContent {
        RepostContent(id: id, author: "Marie", content: "Hello", type: "POST", media: media)
    }

    // MARK: - RF1 — repostMediaPreviewModel

    func test_repostMediaPreviewModel_emptyMedia_isNil() {
        let model = FeedRepostQuoteCard.mediaPreviewModel(for: postRepost(media: []))
        XCTAssertNil(model, "A text-only repost must keep its byte-identical layout (no preview block)")
    }

    func test_repostMediaPreviewModel_singleMedia_primaryAndCountOne() {
        let img = FeedMedia.image(url: "https://cdn/a.jpg")
        let model = FeedRepostQuoteCard.mediaPreviewModel(for: postRepost(media: [img]))
        XCTAssertEqual(model?.primary.id, img.id)
        XCTAssertEqual(model?.count, 1)
    }

    func test_repostMediaPreviewModel_multiMedia_primaryIsFirstAndCountTotal() {
        let first = FeedMedia.image(url: "https://cdn/a.jpg")
        let model = FeedRepostQuoteCard.mediaPreviewModel(
            for: postRepost(media: [first, .image(url: "https://cdn/b.jpg"), .video(duration: 4)])
        )
        XCTAssertEqual(model?.primary.id, first.id)
        XCTAssertEqual(model?.count, 3)
    }

    // MARK: - RF1 — tap routing (review correction)

    func test_repostTapTargetId_routesToOriginalRepostedPost_notOuterCard() {
        let repost = postRepost(id: "originalPost", media: [.image()])
        XCTAssertEqual(FeedRepostQuoteCard.tapTargetId(for: repost), "originalPost",
                       "Tapping the reposted media must open the ORIGINAL reposted post, not the reposter's card")
    }

    // MARK: - RF2 — reelVideoMedia resolver

    func test_reelVideoMedia_videoReel_returnsVideo() {
        let video = FeedMedia.video(duration: 12)
        let media = ReelRepostEmbedCell.reelVideoMedia(for: reelRepost(media: [.image(), video]))
        XCTAssertEqual(media?.id, video.id)
        XCTAssertEqual(media?.type, .video)
    }

    func test_reelVideoMedia_audioOnlyReel_isNil() {
        XCTAssertNil(ReelRepostEmbedCell.reelVideoMedia(for: reelRepost(media: [.audio(duration: 10)])),
                     "Audio-only reels keep the tinted music backdrop — no autoplay surface")
    }

    func test_reelVideoMedia_imageOnlyReel_isNil() {
        XCTAssertNil(ReelRepostEmbedCell.reelVideoMedia(for: reelRepost(media: [.image()])))
    }

    func test_reelVideoMedia_nonReelRepost_isNil() {
        XCTAssertNil(ReelRepostEmbedCell.reelVideoMedia(for: postRepost(media: [.video(duration: 3)])),
                     "A POST/STATUS repost is not a reel — primaryReelMedia is nil")
    }

    // MARK: - RF2 — cell identity election key (review correction)

    func test_reelCellId_isContainingPostId_notRepostedReelId() {
        let post = FeedPost(
            id: "outerPostB",
            author: "Alex",
            type: "POST",
            content: "republished a reel",
            repost: reelRepost(id: "reelX", media: [.video(duration: 9)])
        )
        let cell = ReelRepostEmbedCell(post: post)
        XCTAssertEqual(cell.reelCellId, "outerPostB",
                       "Election must key on the containing (reposter's) post id")
        XCTAssertNotEqual(cell.reelCellId, post.repost?.id,
                          "Keying on the reposted reel id would collide with the native reel card")
    }

    // MARK: - Accessibility label (children: .ignore drops caption + likes)

    func test_reelCardAccessibilityLabel_withCaption_includesAuthorCaptionAndLikes() {
        let repost = RepostContent(author: "Marie", content: "Ma super vidéo", likes: 42, type: "REEL")
        let label = ReelRepostEmbedCell.reelCardAccessibilityLabel(for: repost)
        XCTAssertTrue(label.contains("Marie"), "The reel author must be announced")
        XCTAssertTrue(label.contains("Ma super vidéo"),
                      "The reel caption must reach VoiceOver — children: .ignore drops it otherwise")
        XCTAssertTrue(label.contains("42"), "The like count is visible, so it must be announced")
    }

    /// #16002 — la légende du réel cité est celle du Prisme, au rang 2.
    func test_reelCardAccessibilityLabel_announcesThePrismCaption_atSecondRank() {
        let repost = RepostContent(author: "Marie", content: "Hello", likes: 1, type: "REEL",
                                   originalLanguage: "en", translations: ["fr": PostTranslation(text: "Bonjour")])
            .resolved(preferredLanguages: ["fr", "en"])
        let label = ReelRepostEmbedCell.reelCardAccessibilityLabel(for: repost)
        XCTAssertTrue(label.contains("Bonjour"))
        XCTAssertFalse(label.contains("Hello"))
    }

    func test_reelCardAccessibilityLabel_emptyCaption_omitsCaptionSegmentWithoutEmptyPunctuation() {
        let repost = RepostContent(author: "Marie", content: "", likes: 3, type: "REEL")
        let label = ReelRepostEmbedCell.reelCardAccessibilityLabel(for: repost)
        XCTAssertTrue(label.contains("Marie"))
        XCTAssertTrue(label.contains("3"))
        XCTAssertFalse(label.contains(". ."),
                       "A blank caption must not leave a dangling '. .' separator")
    }

    // MARK: - #25461 (reels-17, 18) — le ▶ quitte la vidéo qui joue, les marques sont du verre du kit

    func test_playBadge_videoAtRest_isShown() {
        XCTAssertTrue(ReelRepostPlayBadgeRule.shows(isVideo: true, isActive: false, isEngineOwned: false))
    }

    func test_playBadge_electedButEngineNotYetOwned_staysShown() {
        XCTAssertTrue(ReelRepostPlayBadgeRule.shows(isVideo: true, isActive: true, isEngineOwned: false))
    }

    func test_playBadge_videoPlayingInline_isUnloaded() {
        XCTAssertFalse(ReelRepostPlayBadgeRule.shows(isVideo: true, isActive: true, isEngineOwned: true))
    }

    func test_playBadge_nonVideo_isNeverShown() {
        XCTAssertFalse(ReelRepostPlayBadgeRule.shows(isVideo: false, isActive: false, isEngineOwned: false))
    }

    func test_cell_drawsItsMarksWithKitGlass_andNamesTheAuthorOnce() throws {
        let cell = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/ReelRepostEmbedCell.swift"))
        XCTAssertFalse(cell.contains(".ultraThinMaterial"), "les marques de la bande sont du verre du kit")
        XCTAssertEqual(cell.components(separatedBy: ".meeshyGlass(in: Circle())").count - 1, 1,
                       "le badge « réel » est du verre du kit")
        XCTAssertTrue(cell.contains("MeeshyPlayBadge()"), "le ▶ est la pastille de lecture du kit (#21859)")
        XCTAssertFalse(cell.contains("Image(systemName: \"play.fill\")"), "aucun ▶ redessiné à la main")
        XCTAssertTrue(cell.contains("ReelRepostPlayBadgeRule.shows("))
        XCTAssertTrue(cell.contains(".meeshyMotion(.rise, value: showsPlayBadge"))
        XCTAssertEqual(cell.components(separatedBy: "repost.authorUsername ?? repost.author").count - 1, 1,
                       "le @pseudo de l'auteur n'est écrit qu'une fois sur la carte (règle 3)")
    }
}
