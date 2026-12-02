import XCTest
@testable import Meeshy
import MeeshySDK

/// #10325 — une publication mise hors ligne par la modération ne se rouvre ni
/// ne se republie, et l'auteur lit POURQUOI au lieu d'un « Erreur » muet.
@MainActor
final class PostAvailabilityNoticeTests: XCTestCase {

    private static func forbidden(_ code: String) -> MeeshyError {
        MeeshyError.forbidden(reason: "refusé", body: Data(#"{"success":false,"code":"\#(code)"}"#.utf8))
    }

    private static let genericRepostError = String(localized: "feed.repost.error", defaultValue: "Erreur lors du repost", bundle: .main)
    private static let genericEditError = String(localized: "post.detail.edit.error", defaultValue: "Erreur lors de la modification", bundle: .main)

    // MARK: - Le motif de chaque refus

    func test_refusalText_moderationHeld_isTheModerationReason() {
        let text = PostAvailabilityNotice.refusalText(Self.forbidden("POST_MODERATION_HELD"))
        XCTAssertEqual(text, PostAvailabilityNotice.text(for: .moderationHeld))
        XCTAssertNotEqual(text, Self.genericEditError)
    }

    func test_refusalText_repostAudienceBroader_isTheAudienceReason() {
        XCTAssertEqual(PostAvailabilityNotice.refusalText(Self.forbidden("REPOST_AUDIENCE_BROADER")),
                       PostAvailabilityNotice.text(for: .repostAudienceBroader))
    }

    func test_refusalText_postNotFound_isTheUnavailableReason() {
        let text = PostAvailabilityNotice.refusalText(MeeshyError.server(statusCode: 404, message: "Post not found"))
        XCTAssertEqual(text, PostAvailabilityNotice.text(for: .sourceUnavailable))
        XCTAssertNotEqual(text, Self.genericRepostError)
    }

    func test_refusalText_otherError_isNil() {
        XCTAssertNil(PostAvailabilityNotice.refusalText(URLError(.timedOut)))
    }

    func test_text_eachRefusalHasItsOwnSentence() {
        let sentences = Set([
            PostAvailabilityNotice.text(for: .moderationHeld),
            PostAvailabilityNotice.text(for: .repostAudienceBroader),
            PostAvailabilityNotice.text(for: .sourceUnavailable),
        ])
        XCTAssertEqual(sentences.count, 3)
    }

    // MARK: - Republier une source hors ligne

    func test_listedRepost_sourceHeldOffline_saysThePublicationIsNoLongerAvailable() async {
        let service = MockPostService()
        service.repostResult = .failure(MeeshyError.server(statusCode: 404, message: "Post not found"))
        let toasts = MockFeedbackToast()
        let reposter = ListedPostReposter(
            publisher: RepostPublisher(postService: service, offlineQueue: MockOfflineQueue(), isOffline: { false }),
            toasts: toasts
        )

        let accepted = await reposter.repost(FeedPost(id: "held", author: "alice", type: "POST", content: "x"))

        XCTAssertFalse(accepted, "la carte retire son optimiste")
        XCTAssertEqual(toasts.errorMessages, [PostAvailabilityNotice.text(for: .sourceUnavailable)])
    }

    // MARK: - Élargir l'audience d'une publication tenue hors ligne

    func test_updatePost_moderationHeld_restoresServedAudienceAndSaysWhy() async {
        let service = MockPostService()
        service.getPostResult = .success(JSONStub.decode("""
        {"id":"p1","type":"POST","content":"Hello","visibility":"PRIVATE","createdAt":"2026-01-01T00:00:00.000Z","author":{"id":"a1","username":"alice"}}
        """))
        service.createResult = .failure(Self.forbidden("POST_MODERATION_HELD"))
        let sut = PostDetailViewModel(
            postService: service,
            languageProvider: MockLanguageProvider(preferredLanguages: []),
            offlineQueue: MockOfflineQueue(),
            socialSocket: MockSocialSocket()
        )
        await sut.loadPost("p1")

        await sut.updatePost(content: "Hello", visibility: "PUBLIC", visibilityUserIds: nil)

        XCTAssertEqual(sut.post?.visibility, "PRIVATE", "l'audience servie revient")
        XCTAssertEqual(FeedbackToastManager.shared.currentToast?.message,
                       PostAvailabilityNotice.text(for: .moderationHeld))
    }
}
