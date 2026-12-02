import XCTest
import MeeshySDK
@testable import Meeshy

/// Répondre à un message-carte montre la carte dans la citation, la réponse
/// dessous — comme une image ou une vidéo citée. La règle est jugée ici ; son
/// montage dans les trois peaux l'est par la garde de source plus bas.
final class QuotedContentCardTests: XCTestCase {

    private let tracked = "https://meeshy.me/l/Ab3xYz"
    private let direct = "https://meeshy.me/reel/0123456789abcdef01234567"

    private func reference(
        preview: String,
        type: String? = nil,
        thumbnail: String? = nil,
        isProtected: Bool? = nil,
        isStory: Bool = false,
        mood: String? = nil,
        anonymous: Bool? = nil
    ) -> ReplyReference {
        var reference = ReplyReference(
            messageId: "m1", authorName: "Bob", previewText: preview,
            attachmentType: type,
            attachmentThumbnailUrl: thumbnail,
            attachmentIsProtected: isProtected,
            isStoryReply: isStory
        )
        reference.moodEmoji = mood
        reference.authorIsAnonymous = anonymous
        return reference
    }

    // MARK: - La carte

    func test_contentCard_trackedLinkInQuotedText_returnsTheCard() {
        let card = QuotedReplyPresentation.contentCard(for: reference(preview: "Regarde \(tracked)"))
        XCTAssertEqual(card?.url, tracked)
        XCTAssertEqual(card?.target, .tracked(token: "Ab3xYz"))
    }

    func test_contentCard_directReelLink_returnsTheCard() {
        let card = QuotedReplyPresentation.contentCard(for: reference(preview: "🔗 Réel de Amani :\n\(direct)"))
        XCTAssertEqual(card?.url, direct)
    }

    func test_contentCard_ordinaryLink_returnsNil() {
        XCTAssertNil(QuotedReplyPresentation.contentCard(for: reference(preview: "https://example.com/a")))
    }

    func test_contentCard_protectedQuote_returnsNil() {
        XCTAssertNil(QuotedReplyPresentation.contentCard(for: reference(preview: tracked, isProtected: true)))
    }

    func test_contentCard_storyMoodOrAnonymousAuthor_returnsNil() {
        XCTAssertNil(QuotedReplyPresentation.contentCard(for: reference(preview: tracked, isStory: true)))
        XCTAssertNil(QuotedReplyPresentation.contentCard(for: reference(preview: tracked, mood: "😀")))
        XCTAssertNil(QuotedReplyPresentation.contentCard(for: reference(preview: tracked, anonymous: true)))
    }

    func test_contentCard_quotedMediaKeepsItsFace_returnsNil() {
        let quote = reference(preview: tracked, type: "image", thumbnail: "https://c/t.jpg")
        XCTAssertNil(QuotedReplyPresentation.contentCard(for: quote))
    }

    // MARK: - Le texte cité

    func test_displayedPreviewText_dropsTheLinkTheCardReplaces() {
        let quote = reference(preview: "Regarde ça\n\(tracked)")
        XCTAssertEqual(QuotedReplyPresentation.displayedPreviewText(for: quote), "Regarde ça")
    }

    func test_displayedPreviewText_sharePhraseOnly_isEmpty() {
        let quote = reference(preview: "🔗 Réel de Amani : \(direct)")
        XCTAssertEqual(QuotedReplyPresentation.displayedPreviewText(for: quote), "")
    }

    func test_displayedPreviewText_withoutCard_isUnchanged() {
        let quote = reference(preview: "Voir https://example.com/a")
        XCTAssertEqual(QuotedReplyPresentation.displayedPreviewText(for: quote), "Voir https://example.com/a")
    }

    // MARK: - Montage dans les trois peaux

    func test_everyQuoteSkin_mountsTheContentCard() throws {
        for path in [
            "Meeshy/Features/Main/Views/Bubble/BubbleQuotedReply.swift",
            "Meeshy/Features/Focal/Row/FocalQuotedReplyView.swift",
            "Meeshy/Features/River/View/RiverBubbleView.swift"
        ] {
            let source = try AppSourceGuard.unit(path)
            XCTAssertTrue(source.contains("QuotedContentLinkCard("), "\(path) doit monter la carte du contenu cité")
        }
    }
}
