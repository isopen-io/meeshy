import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// #26806, #26805, #25084 — ce qu'une carte ou une mention posée sur une scène
/// compte, ouvre et dit, et les lecteurs qui la montent.
@MainActor
final class SceneOpeningsReachTests: XCTestCase {

    private let publication = SceneContentRef(postId: "66f0c0ffee0000000000c0de", type: .reel)

    // MARK: - L'impression

    func test_anImpressionCounts_onlyWhenTheReaderSeesThePublication() {
        let postId = publication.postId
        XCTAssertEqual(SceneContentReach.countedPostId(publication, state: .ready, isOnScreen: true), postId)
        XCTAssertNil(SceneContentReach.countedPostId(publication, state: .ready, isOnScreen: false), "page voisine")
        XCTAssertNil(SceneContentReach.countedPostId(publication, state: .loading, isOnScreen: true))
        XCTAssertNil(SceneContentReach.countedPostId(publication, state: .unavailable, isOnScreen: true))
        XCTAssertNil(SceneContentReach.countedPostId(publication, state: nil, isOnScreen: true))
    }

    // MARK: - Le toucher et ce que VoiceOver lit

    func test_aCardOpens_unlessThePublicationIsUnavailable() {
        XCTAssertTrue(SceneContentReach.mayOpen(state: nil))
        XCTAssertTrue(SceneContentReach.mayOpen(state: .loading))
        XCTAssertTrue(SceneContentReach.mayOpen(state: .ready))
        XCTAssertFalse(SceneContentReach.mayOpen(state: .unavailable))
    }

    func test_theLabel_saysWhoWhatAndHowMuch() {
        let face = SceneContentCardFace(state: .ready, kind: .reel, kindTitle: ContentLinkCardCopy.kind(.reel),
                                        author: "Amani", text: "Coucher de soleil",
                                        counts: .init(views: 1234, likes: 5, comments: 2))
        let label = SceneContentReach.label(for: face, type: .reel)
        for part in [ContentLinkCardCopy.byAuthor(.reel, author: "Amani"), "Coucher de soleil",
                     ContentLinkCardCopy.views(1234), ContentLinkCardCopy.likes(5), ContentLinkCardCopy.comments(2)] {
            XCTAssertTrue(label.contains(part), "« \(part) » manque à « \(label) »")
        }
    }

    func test_theLabel_ofACardWithNothingToShow() {
        XCTAssertEqual(SceneContentReach.label(for: nil, type: .story), ContentLinkCardCopy.kind(.story))
        let gone = SceneContentCardFace(state: .unavailable, kind: .story, kindTitle: ContentLinkCardCopy.kind(.story))
        XCTAssertEqual(SceneContentReach.label(for: gone, type: .story), ContentLinkCardCopy.unavailable)
    }

    // MARK: - La mention

    private func mention(_ text: String) throws -> StorySceneMentionFrame.Posed {
        var badge = StoryTextObject(id: "mention", text: text)
        badge.referenceUserId = "u-amani"
        return try XCTUnwrap(StorySceneMentionFrame.mentions(in: [badge]).first)
    }

    func test_aMention_opensItsPerson_evenWhenItsWordsChanged() throws {
        XCTAssertEqual(SceneMentionReaderOverlay.person(of: try mention("@amani")).username, "amani")
        let renamed = SceneMentionReaderOverlay.person(of: try mention("Ma sœur"))
        XCTAssertEqual(renamed.userId, "u-amani")
        XCTAssertEqual(renamed.username, "u-amani", "l'identité ouvre le profil quand le pseudo n'est plus écrit")
    }

    func test_theProfileAddress_isAWebAddressTheAppOpens() {
        let person = ProfileSheetUser(userId: "u-amani", username: "amani d")
        XCTAssertEqual(SceneOpeningsLayer.profileURL(of: person)?.absoluteString, "https://meeshy.me/u/amani%20d")
    }

    // MARK: - Les lecteurs qui la montent

    /// Chaque écran qui LIT une scène monte ses cibles : sans cela, l'objet est
    /// dessiné et le toucher ne fait rien, sans que rien ne rougisse.
    func test_everySceneReader_mountsTheOpenings() throws {
        let readers = [
            "Features/Stories/Views/StoryViewerView+Canvas+Layers.swift": "StoryReaderSceneTapTargets",
            "Features/Main/Views/FeedSceneAutoplay.swift": "SceneOpeningsMount",
            "Features/Main/Views/PostSceneMosaic.swift": "SceneOpeningsMount",
            "Features/Main/Views/PostDetailView+Canvas.swift": "SceneOpeningsMount",
            "Features/Main/Views/ReelsPlayerView+Scene.swift": "SceneOpeningsMount",
            "Features/Main/Views/ConversationMediaGalleryView+ScenePage.swift": "SceneOpeningsMount",
        ]
        for (path, mount) in readers {
            let file = AppSourceGuard.appRoot.appendingPathComponent("Meeshy").appendingPathComponent(path)
            let source = AppSourceGuard.stripComments(try String(contentsOf: file, encoding: .utf8))
            XCTAssertGreaterThan(AppSourceGuard.occurrences(ofIdentifier: mount, in: source), 0, path)
        }
    }
}
