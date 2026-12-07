import XCTest
@testable import Meeshy
import MeeshySDK

/// **Une story ouverte depuis une carte reçue montre SES j'aime et MON j'aime** (#22630).
///
/// La carte d'un contenu partagé lit le post servi (`GET /posts/:id`), puis son
/// toucher ouvre le lecteur des stories par `StoryDoor`. Quand la story était
/// déjà dans le tray, la porte l'ouvrait telle que le tray la tenait — compteur
/// à zéro, mon j'aime absent — et rien ne la relisait : `ensureStoryLoaded` ne
/// refetch jamais une story présente. La porte ouvre désormais tout de suite,
/// puis remplace l'item par sa version servie.
@MainActor
final class StoryDoorServedEngagementTests: StoryViewModelTestCase {

    private static let storyId = "s-card"
    private static let authorId = "u-author"

    private final class SpyViewer: StoryViewerCoordinating {
        private(set) var requests: [StoryViewerRequest] = []
        private(set) var fetchesSeenAtPresent: [Int] = []
        let stories: MockStoryService

        init(stories: MockStoryService) { self.stories = stories }

        func present(_ request: StoryViewerRequest) {
            requests.append(request)
            fetchesSeenAtPresent.append(stories.fetchPostCallCount)
        }
    }

    // MARK: - Fabriques

    private static func servedStory(likes: Int, mine: [String]) -> APIPost {
        let mineJSON = mine.map { "\"\($0)\"" }.joined(separator: ",")
        return JSONStub.decode("""
        {
            "id": "\(storyId)",
            "type": "STORY",
            "content": "Story content",
            "createdAt": "\(isoDate(offset: -120))",
            "expiresAt": "\(isoDate(offset: 3600))",
            "author": {"id": "\(authorId)", "username": "amani"},
            "likeCount": \(likes),
            "reactionSummary": {"❤️": \(likes)},
            "currentUserReactions": [\(mineJSON)],
            "isLikedByMe": \(!mine.isEmpty)
        }
        """)
    }

    private func trayHoldsTheStoryUnliked() {
        sut.storyGroups = [makeStoryGroup(userId: Self.authorId, username: "amani",
                                          stories: [makeStoryItem(id: Self.storyId)])]
    }

    private func trayStory() -> StoryItem? {
        sut.storyGroups.flatMap(\.stories).first { $0.id == Self.storyId }
    }

    private func makeDoor(viewer: SpyViewer, likeIsPending: Bool = false) -> StoryDoor {
        StoryDoor(tray: sut, viewer: viewer, stories: mockStoryService, myId: { "viewer-me" },
                  likeIsPending: { _ in likeIsPending })
    }

    // MARK: - Témoins

    func test_open_storyAlreadyInTray_servesTheServerLikeCountAndMyLike() async throws {
        trayHoldsTheStoryUnliked()
        mockStoryService.fetchPostResult = .success(Self.servedStory(likes: 4, mine: ["❤️"]))
        let viewer = SpyViewer(stories: mockStoryService)

        await makeDoor(viewer: viewer).open(postId: Self.storyId) { XCTFail("la story existe") }

        let story = try XCTUnwrap(trayStory())
        XCTAssertEqual(story.reactionCount, 4, "le compteur de j'aime est celui du serveur")
        XCTAssertTrue(story.currentUserHasReacted, "mon j'aime est reconnu")
        XCTAssertEqual(mockStoryService.lastFetchPostId, Self.storyId)
    }

    func test_open_withALikeStillQueuedOffline_keepsTheOptimisticTrayState() async throws {
        trayHoldsTheStoryUnliked()
        mockStoryService.fetchPostResult = .success(Self.servedStory(likes: 0, mine: []))
        let viewer = SpyViewer(stories: mockStoryService)

        await makeDoor(viewer: viewer, likeIsPending: true).open(postId: Self.storyId) { XCTFail("la story existe") }

        XCTAssertEqual(viewer.requests.count, 1, "la story s'ouvre quand même")
        XCTAssertEqual(mockStoryService.fetchPostCallCount, 0, "la relecture ne défait pas un j'aime en file")
    }

    func test_open_storyAlreadyInTray_presentsBeforeTheReread_onTheStoryItself() async {
        trayHoldsTheStoryUnliked()
        mockStoryService.fetchPostResult = .success(Self.servedStory(likes: 4, mine: ["❤️"]))
        let viewer = SpyViewer(stories: mockStoryService)

        await makeDoor(viewer: viewer).open(postId: Self.storyId) {}

        XCTAssertEqual(viewer.fetchesSeenAtPresent, [0], "le lecteur s'ouvre sans attendre le réseau")
        XCTAssertEqual(viewer.requests.first?.id, Self.authorId)
        XCTAssertEqual(viewer.requests.first?.postId, Self.storyId, "le lecteur s'ouvre à l'index du contenu")
    }

    func test_open_storyAlreadyInTray_serverUnreachable_keepsWhatTheTrayHeld() async throws {
        trayHoldsTheStoryUnliked()
        mockStoryService.fetchPostResult = .failure(URLError(.notConnectedToInternet))
        let viewer = SpyViewer(stories: mockStoryService)

        await makeDoor(viewer: viewer).open(postId: Self.storyId) { XCTFail("la story existe") }

        XCTAssertEqual(viewer.requests.count, 1)
        XCTAssertEqual(try XCTUnwrap(trayStory()).reactionCount, 0)
    }

    func test_open_storyAbsentFromTray_readsItOnce_withItsLikes() async throws {
        mockStoryService.fetchPostResult = .success(Self.servedStory(likes: 2, mine: ["❤️"]))
        let viewer = SpyViewer(stories: mockStoryService)

        await makeDoor(viewer: viewer).open(postId: Self.storyId) { XCTFail("la story existe") }

        XCTAssertEqual(mockStoryService.fetchPostCallCount, 1, "une lecture, pas deux")
        XCTAssertEqual(viewer.requests.first?.postId, Self.storyId)
        let story = try XCTUnwrap(trayStory())
        XCTAssertEqual(story.reactionCount, 2)
        XCTAssertTrue(story.currentUserHasReacted)
    }

    /// La route poussée par la Vitrine (`storyDetail:<id>`) passe par la même porte,
    /// sur iPhone comme sur iPad : elle ouvrait l'item du tray sans le relire.
    func test_pushedStoryRoute_goesThroughTheDoor_onIPhoneAndIPad() throws {
        for path in ["Meeshy/Features/Main/Views/RootView.swift", "Meeshy/Features/Main/Views/iPadRootView+Navigation.swift"] {
            let source = AppSourceGuard.stripComments(try AppSourceGuard.unit(path))
            let route = try XCTUnwrap(source.range(of: "routeName.hasPrefix(\"storyDetail:\")"), path)
            let tail = String(source[route.upperBound...].prefix(400))
            XCTAssertTrue(tail.contains("StoryDoor(tray: storyViewModel, viewer: storyViewerCoordinator)"), path)
            XCTAssertFalse(tail.contains("groupIndex(forStoryId:"), path)
        }
    }
}
