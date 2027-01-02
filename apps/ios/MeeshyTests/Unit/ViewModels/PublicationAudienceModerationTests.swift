import XCTest
import Combine
@testable import Meeshy
import MeeshySDK
import MeeshyUI

/// La route des gestes, sans réseau : rend le niveau demandé, ou `failure`.
final class AudienceServiceStub: PublicationAudienceServiceProviding, @unchecked Sendable {
    var failure: Error?
    private(set) var calls: [(postId: String, level: String, reason: String?)] = []

    func setAudience(postId: String, level: String, reason: String?) async throws -> String {
        calls.append((postId, level, reason))
        if let failure { throw failure }
        return level
    }
}

/// **« Vues » et « Visibilité… » sur la publication d'un autre** (#26973,
/// #26974) : les niveaux offerts, la règle du motif selon le rang, l'appel
/// envoyé, et l'effet sur place ou son retour arrière.
@MainActor
final class PublicationAudienceModerationTests: XCTestCase {

    private static func post(id: String, type: String = "POST", authorId: String = "author-1", visibility: String? = "PUBLIC") -> FeedPost {
        var post = FeedPost(id: id, author: "alice", authorId: authorId, type: type, content: "contenu")
        post.visibility = visibility
        return post
    }

    private static func refusal() -> AudienceServiceStub {
        let stub = AudienceServiceStub()
        stub.failure = APIError.serverError(403, "AUDIENCE_WIDENING")
        return stub
    }

    private static let change = PublicationAudienceChange(level: .close, reason: "Hors charte", rule: .required)

    // MARK: - Niveaux

    func test_levels_offerOnlyWhatTheServerAccepts() {
        let expected: [String: [PostVisibility]] = [
            "PUBLIC": [.acquaintances, .friends, .close, .blood, .community, .private],
            "ACQUAINTANCES": [.close, .blood, .private],
            "FRIENDS": [.close, .blood, .private],
            "CLOSE": [.blood, .private],
            "BLOOD": [.private], "COMMUNITY": [.private], "EXCEPT": [.private], "ONLY": [.private],
            "PRIVATE": [], "INCONNUE": [],
        ]
        for (served, levels) in expected {
            XCTAssertEqual(PostVisibility.moderationLevels(servedAs: served), levels, served)
        }
        XCTAssertEqual(PostVisibility.moderationLevels(servedAs: nil), [])
    }

    // MARK: - Motif

    private func change(_ role: String?, _ reason: String?, level: PostVisibility = .close) -> PublicationAudienceChange {
        PublicationAudienceChange(level: level, reason: reason, rule: .of(role: role))
    }

    func test_moderator_mustGiveAReason_andTheAuthorIsAlwaysTold() {
        for role in ["MODERATOR", nil] {
            XCTAssertEqual(ModerationReasonRule.of(role: role), .required)
            XCTAssertFalse(ModerationReasonRule.of(role: role).accepts("   "))
            XCTAssertTrue(change(role, "Hors charte").tellsAuthor)
        }
    }

    func test_admin_mayOmitTheReason_andTheAuthorIsAlwaysTold() {
        XCTAssertTrue(ModerationReasonRule.of(role: "ADMIN").accepts("  "))
        XCTAssertTrue(change("ADMIN", nil).tellsAuthor)
        XCTAssertTrue(change("ADMIN", "Hors charte").tellsAuthor)
    }

    func test_bigboss_mayOmitTheReason_andTheAuthorIsToldOnlyWithOne() {
        XCTAssertTrue(ModerationReasonRule.of(role: "BIGBOSS").accepts("  "))
        XCTAssertFalse(change("BIGBOSS", nil).tellsAuthor)
        XCTAssertTrue(change("BIGBOSS", "Hors charte").tellsAuthor)
    }

    func test_aWrittenReason_isValidatedForEveryRank() {
        for role in ["MODERATOR", "ADMIN", "BIGBOSS"] {
            let rule = ModerationReasonRule.of(role: role)
            XCTAssertFalse(rule.accepts(" ab "), role)
            XCTAssertTrue(rule.accepts(" abc "), role)
            XCTAssertFalse(rule.accepts(String(repeating: "a", count: 501)), role)
        }
    }

    func test_notice_differsByRank() {
        XCTAssertEqual(Set(["MODERATOR", "ADMIN", "BIGBOSS"].map { ModerationReasonRule.of(role: $0).notice }).count, 3)
    }

    func test_success_announcesTheAuthorOnlyWhenTold() {
        XCTAssertEqual(change("ADMIN", nil).successText, change("MODERATOR", "Hors charte").successText)
        XCTAssertNotEqual(change("BIGBOSS", nil).successText, change("BIGBOSS", "Hors charte").successText)
        let told = PublicationWithdrawal.makePrivate(change("ADMIN", nil, level: .private)).successText(deleted: "x")
        let silent = PublicationWithdrawal.makePrivate(change("BIGBOSS", nil, level: .private)).successText(deleted: "x")
        XCTAssertEqual(told, PublicationWithdrawal.madePrivateText(tellsAuthor: true))
        XCTAssertEqual(silent, PublicationWithdrawal.madePrivateText(tellsAuthor: false))
        XCTAssertNotEqual(told, silent)
    }

    func test_removal_stillRequiresAReason() {
        XCTAssertEqual(ContentModerationGesture.remove.reasonRule, .required)
    }

    // MARK: - Appel

    func test_service_postsTheSetVisibilityGesture() async throws {
        let api = MockAPIClientForApp()
        let receipt: APIResponse<PublicationAudienceReceipt> = JSONStub.decode(#"{"success":true,"data":{"visibility":"CLOSE"}}"#)
        api.stub("/admin/posts/p1/gestures", result: receipt)
        let sut = PublicationAudienceService(api: api)

        let served = try await sut.setAudience(postId: "p1", level: "CLOSE", reason: nil)
        _ = try await sut.setAudience(postId: "p1", level: "CLOSE", reason: "Hors charte")

        XCTAssertEqual(served, "CLOSE")
        let bodies = try api.lastPostBodies.map { try XCTUnwrap(JSONSerialization.jsonObject(with: $0) as? [String: String]) }
        XCTAssertEqual(bodies, [
            ["gesture": "set-visibility", "visibility": "CLOSE"],
            ["gesture": "set-visibility", "visibility": "CLOSE", "reason": "Hors charte"],
        ])
    }

    // MARK: - Effet sur place, retour arrière

    func test_feed_changesInPlace_andRollsBackWhenRefused() async {
        let sut = FeedViewModel(api: MockAPIClientForApp(), socialSocket: MockSocialSocket(), postService: MockPostService(), offlineQueue: MockOfflineQueue())
        sut.posts = [Self.post(id: "p1"), Self.post(id: "p2")]
        let stub = AudienceServiceStub()

        await PublicationAudienceModeration.change("p1", Self.change, in: sut, with: stub)
        XCTAssertEqual(sut.posts.map(\.visibility), ["CLOSE", "PUBLIC"])
        XCTAssertEqual(stub.calls.first?.postId, "p1")
        XCTAssertEqual(stub.calls.first?.level, "CLOSE")
        XCTAssertEqual(stub.calls.first?.reason, "Hors charte")

        await PublicationAudienceModeration.change("p2", Self.change, in: sut, with: Self.refusal())
        XCTAssertEqual(sut.posts.map(\.visibility), ["CLOSE", "PUBLIC"])
    }

    func test_reels_changeInPlace_andRollBackWhenRefused() async {
        let sut = ReelsViewModel(service: MockPostService(), cache: MockReelFeedCache(), postDeletedEvents: PassthroughSubject<String, Never>().eraseToAnyPublisher())
        sut.seed(posts: [Self.post(id: "r1", type: "REEL"), Self.post(id: "r2", type: "REEL")], startId: "r1")

        await sut.changeAudience("r1", Self.change, with: AudienceServiceStub())
        await sut.changeAudience("r2", Self.change, with: Self.refusal())

        XCTAssertEqual(sut.reels.map(\.visibility), ["CLOSE", "PUBLIC"])
    }

    func test_postDetail_changesInPlace_andRollsBackWhenRefused() async {
        let sut = PostDetailViewModel(postService: MockPostService(), languageProvider: MockLanguageProvider(preferredLanguages: []), offlineQueue: MockOfflineQueue(), socialSocket: MockSocialSocket())
        sut.post = Self.post(id: "p1")

        await sut.changeAudience("p1", Self.change, with: Self.refusal())
        XCTAssertEqual(sut.post?.visibility, "PUBLIC")
        await sut.changeAudience("p1", Self.change, with: AudienceServiceStub())
        XCTAssertEqual(sut.post?.visibility, "CLOSE")
    }

    func test_story_changesInPlace_staysInTheTray_andRollsBackWhenRefused() async {
        let sut = StoryViewModel(storyService: MockStoryService(), postService: MockPostService(), socialSocket: MockSocialSocket(), api: MockAPIClientForApp())
        var story = StoryItem(id: "s1", content: "a", media: [], storyEffects: nil, createdAt: Date(), expiresAt: Date().addingTimeInterval(72000), isViewed: false)
        story.visibility = "PUBLIC"
        sut.storyGroups = [StoryGroup(id: "author-1", username: "alice", avatarColor: "FF2E63", stories: [story])]

        await StoryPrivatization.changeAudience(of: story, Self.change, in: sut, with: Self.refusal())
        XCTAssertEqual(sut.storyGroups.first?.stories.map(\.visibility), ["PUBLIC"])
        await StoryPrivatization.changeAudience(of: story, Self.change, in: sut, with: AudienceServiceStub())
        XCTAssertEqual(sut.storyGroups.first?.stories.map(\.visibility), ["CLOSE"])
    }

    // MARK: - Offre et menus

    func test_offer_carriesTheLevels_andNoneForAPrivatePost() {
        func offer(_ visibility: String?) -> PublicationModerationOffer? {
            ContentRemovalOffer.publication(for: Self.post(id: "p1", visibility: visibility), viewerId: "mod", viewerRole: "MODERATOR",
                                            withdraw: { _, _ in }, changeAudience: { _, _ in })
        }
        XCTAssertEqual(offer("CLOSE")?.audiences, [.blood, .private])
        XCTAssertEqual(offer("PRIVATE")?.audiences, [])
        XCTAssertNotNil(offer("PRIVATE"), "« Retirer » reste offert")
    }

    func test_storyMenu_putsViewersAndAudienceInTheModerationSection() {
        func plan(own: Bool, moderates: Bool, levels: Bool) -> StoryOptionsMenuPlan {
            StoryOptionsMenuPlan.resolve(hasStory: true, isOwnStory: own, hasAudioTranscript: false, canCompose: false,
                                         canRemove: moderates, offersViewers: moderates, offersAudience: levels)
        }
        XCTAssertTrue(plan(own: false, moderates: true, levels: true).sections.contains([.report, .viewers, .audience, .remove]))
        XCTAssertTrue(plan(own: false, moderates: true, levels: false).sections.contains([.report, .viewers, .remove]))
        XCTAssertTrue(plan(own: false, moderates: false, levels: false).sections.contains([.report]))
        XCTAssertTrue(plan(own: true, moderates: true, levels: true).sections.contains([.delete]))
    }
}
