import XCTest
import MeeshySDK
@testable import Meeshy

private let linkedReelId = "66f0c0ffee0000000000c0de"
private let captionedStoryId = "66f0c0ffee0000000000beef"

/// #19363 (aligné sur la décision #21305) — la légende d'une story ou d'un réel
/// qui porte le lien d'un contenu Meeshy montre sa mini-carte, et l'adresse
/// quitte le texte lu tant que la carte la représente : en chargement, carte
/// montrée ou contenu indisponible. Sur une panne sans rien en cache, ou un
/// lien qui ne désigne pas un contenu, le lien seul reste.
@MainActor
final class CaptionContentLinkTests: XCTestCase {

    // MARK: - Fabriques

    private func reelURL(_ id: String = linkedReelId) -> String { "https://meeshy.me/reel/\(id)" }

    private func makeCard(content: String? = "Le coucher de soleil", type: String = "REEL") -> ContentCard {
        let contentField = content.map { "\"content\":\"\($0)\"," } ?? ""
        let post: APIPost = JSONStub.decode("""
        {"id":"\(linkedReelId)","type":"\(type)",\(contentField)"createdAt":"2026-11-04T09:55:10.287Z",\
        "author":{"id":"a1","username":"amani","displayName":"Amani Diallo"},\
        "viewCount":3,"likeCount":1,"commentCount":0,"bookmarkCount":0}
        """)
        return ContentCard(post: post, preferredLanguages: [])
    }

    private func electedMatch(in caption: String, excluding: String? = captionedStoryId) throws -> ContentLinkMatch {
        try XCTUnwrap(CaptionContentLink.match(in: caption, excludingPostId: excluding))
    }

    // MARK: - Le premier lien de contenu de la légende

    func test_match_captionCitingAReel_electsItsLink() throws {
        let match = try electedMatch(in: "Regardez ça \(reelURL()) incroyable")

        XCTAssertEqual(match.url, reelURL())
        XCTAssertEqual(match.target, .content(ContentPathTarget(postId: linkedReelId, type: .reel)))
    }

    func test_match_trackedShareLink_isElected() throws {
        let match = try electedMatch(in: "🔗 Réel de Amani : https://meeshy.me/l/VePnU2")

        XCTAssertEqual(match.target, .tracked(token: "VePnU2"))
    }

    func test_match_linkToTheCaptionedContentItself_isNeverACard() {
        let caption = "Ma story https://meeshy.me/story/\(captionedStoryId)"

        XCTAssertNil(CaptionContentLink.match(in: caption, excludingPostId: captionedStoryId))
    }

    func test_match_captionWithoutContentLink_isNil() {
        XCTAssertNil(CaptionContentLink.match(in: "Une belle journée https://example.com", excludingPostId: nil))
        XCTAssertNil(CaptionContentLink.match(in: "", excludingPostId: nil))
    }

    func test_match_sameCaptionAskedTwice_givesTheSameElection() throws {
        let caption = "Encore \(reelURL())"

        XCTAssertEqual(try electedMatch(in: caption), try electedMatch(in: caption))
    }

    // MARK: - Le texte lu perd l'adresse que la carte représente

    func test_displayedCaption_whileTheCardLoads_hidesTheLinkAndKeepsTheSurroundingText() throws {
        let caption = "Regardez ça \(reelURL()) incroyable"
        let match = try electedMatch(in: caption)

        XCTAssertEqual(CaptionContentLink.displayedCaption(caption, hiding: match, phase: .loading),
                       "Regardez ça incroyable")
    }

    func test_displayedCaption_cardShown_dropsTheShareSentenceWithItsLink() throws {
        let caption = "🔗 Réel de Amani : \(reelURL())\nÀ voir absolument"
        let match = try electedMatch(in: caption)

        XCTAssertEqual(CaptionContentLink.displayedCaption(caption, hiding: match, phase: .card(makeCard())),
                       "À voir absolument")
    }

    func test_displayedCaption_bareShareLink_leavesNothingToRead() throws {
        let caption = reelURL()
        let match = try electedMatch(in: caption)

        XCTAssertEqual(CaptionContentLink.displayedCaption(caption, hiding: match, phase: .card(makeCard())), "")
    }

    func test_displayedCaption_contentUnavailable_stillHidesTheDeadLink() throws {
        let caption = "Avant \(reelURL())"
        let match = try electedMatch(in: caption)

        XCTAssertEqual(CaptionContentLink.displayedCaption(caption, hiding: match, phase: .unavailable(.reel)), "Avant")
    }

    func test_displayedCaption_networkFailureWithoutCache_keepsTheLinkAlone() throws {
        let caption = "Avant \(reelURL())"
        let match = try electedMatch(in: caption)

        XCTAssertEqual(CaptionContentLink.displayedCaption(caption, hiding: match, phase: .fallback), caption)
    }

    // MARK: - La mini-carte garde sa hauteur d'un état à l'autre

    func test_miniCardHeight_isTheSameWhileLoadingShownOrUnavailable_andAtLeastATapTarget() {
        let heights = [
            ContentLinkMiniCardLayout.reservedHeight(for: .loading),
            ContentLinkMiniCardLayout.reservedHeight(for: .card(makeCard())),
            ContentLinkMiniCardLayout.reservedHeight(for: .unavailable(.reel)),
        ]

        XCTAssertEqual(Set(heights.compactMap { $0 }).count, 1, "aucun saut entre chargement, carte et indisponible")
        XCTAssertEqual(heights.compactMap { $0 }.count, 3)
        XCTAssertGreaterThanOrEqual(heights[0] ?? 0, MeeshyControlSize.tapTarget)
    }

    func test_miniCardHeight_fallback_reservesNothing() {
        XCTAssertNil(ContentLinkMiniCardLayout.reservedHeight(for: .fallback))
    }

    func test_miniCardThumbnail_isFortyPoints() {
        XCTAssertEqual(ContentLinkMiniCardLayout.thumbnailSide, 40)
    }

    // MARK: - Ce que la mini-carte montre et ce qu'elle dit à VoiceOver

    func test_headline_saysTypeThenAuthor() {
        XCTAssertEqual(ContentLinkMiniCardCopy.headline(for: makeCard()),
                       "\(ContentLinkCardCopy.kind(.reel)) · Amani Diallo")
    }

    func test_accessibilityLabel_saysTypeAuthorAndText() {
        let expected = "\(ContentLinkCardCopy.byAuthor(.reel, author: "Amani Diallo")). Le coucher de soleil"

        XCTAssertEqual(ContentLinkMiniCardCopy.accessibilityLabel(for: makeCard()), expected)
    }

    func test_accessibilityLabel_withoutText_saysTypeAndAuthor() {
        XCTAssertEqual(ContentLinkMiniCardCopy.accessibilityLabel(for: makeCard(content: nil, type: "POST")),
                       ContentLinkCardCopy.byAuthor(.post, author: "Amani Diallo"))
    }
}
