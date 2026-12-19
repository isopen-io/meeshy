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

    private static func servedStory(likes: Int, mine: [String], views: Int = 0) -> APIPost {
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
            "viewCount": \(views),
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

    private func trayHoldsTheStoryLikedOptimistically() {
        var liked = makeStoryItem(id: Self.storyId)
        liked.reactionCount = 1
        liked.currentUserReactions = ["❤️"]
        sut.storyGroups = [makeStoryGroup(userId: Self.authorId, username: "amani", stories: [liked])]
    }

    private func trayStory() -> StoryItem? {
        sut.storyGroups.flatMap(\.stories).first { $0.id == Self.storyId }
    }

    private func makeDoor(viewer: SpyViewer, pendingLike: Bool? = nil, emoji: String? = nil) -> StoryDoor {
        let queued = pendingLike.map { StoryQueuedLike(liked: $0, emoji: emoji) }
        return StoryDoor(tray: sut, viewer: viewer, stories: mockStoryService, myId: { "viewer-me" },
                         pendingLike: { _ in queued })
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

    /// #22635 — un j'aime en file ne fait plus sauter TOUTE la relecture : les
    /// compteurs et les vues viennent du serveur, seul MON j'aime reste local.
    func test_open_withALikeStillQueuedOffline_servesCountersAndViews_andKeepsMyLike() async throws {
        trayHoldsTheStoryLikedOptimistically()
        mockStoryService.fetchPostResult = .success(Self.servedStory(likes: 3, mine: [], views: 9))
        let viewer = SpyViewer(stories: mockStoryService)

        await makeDoor(viewer: viewer, pendingLike: true).open(postId: Self.storyId) { XCTFail("la story existe") }

        XCTAssertEqual(viewer.requests.count, 1, "la story s'ouvre quand même")
        XCTAssertEqual(mockStoryService.fetchPostCallCount, 1, "la relecture a lieu malgré le geste en file")
        let story = try XCTUnwrap(trayStory())
        XCTAssertEqual(story.viewCount, 9, "les vues sont celles du serveur")
        XCTAssertEqual(story.reactionCount, 4, "le compteur servi, plus mon j'aime que le serveur n'a pas encore reçu")
        XCTAssertEqual(story.currentUserReactions, ["❤️"], "mon j'aime en file n'est pas défait")
    }

    /// Le j'aime posé depuis la carte reçue n'a jamais touché le tray : c'est la
    /// file qui dit qu'il existe, et le cœur s'allume quand même.
    func test_open_withALikeQueuedTheTrayNeverSaw_lightsMyLikeOnTheServedCount() async throws {
        trayHoldsTheStoryUnliked()
        mockStoryService.fetchPostResult = .success(Self.servedStory(likes: 2, mine: []))
        let viewer = SpyViewer(stories: mockStoryService)

        await makeDoor(viewer: viewer, pendingLike: true).open(postId: Self.storyId) { XCTFail("la story existe") }

        let story = try XCTUnwrap(trayStory())
        XCTAssertEqual(story.reactionCount, 3)
        XCTAssertTrue(story.currentUserHasReacted)
    }

    /// Une réaction de story n'est pas toujours un cœur : l'emoji en file est
    /// celui qui s'allume, jamais un « ❤️ » posé par défaut.
    func test_open_withAReactionQueued_lightsItsOwnEmoji_notADefaultHeart() async throws {
        trayHoldsTheStoryUnliked()
        mockStoryService.fetchPostResult = .success(Self.servedStory(likes: 2, mine: []))
        let viewer = SpyViewer(stories: mockStoryService)

        await makeDoor(viewer: viewer, pendingLike: true, emoji: "😂").open(postId: Self.storyId) { XCTFail("la story existe") }

        let story = try XCTUnwrap(trayStory())
        XCTAssertEqual(story.currentUserReactions, ["😂"])
        XCTAssertEqual(story.reactionCount, 3)
    }

    func test_open_withAnUnlikeQueued_servedStillLiked_dropsMyLikeFromTheServedCount() async throws {
        trayHoldsTheStoryUnliked()
        mockStoryService.fetchPostResult = .success(Self.servedStory(likes: 2, mine: ["❤️"]))
        let viewer = SpyViewer(stories: mockStoryService)

        await makeDoor(viewer: viewer, pendingLike: false).open(postId: Self.storyId) { XCTFail("la story existe") }

        let story = try XCTUnwrap(trayStory())
        XCTAssertEqual(story.reactionCount, 1, "le retrait en file se retranche du compteur servi")
        XCTAssertFalse(story.currentUserHasReacted)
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

    // MARK: - #22635 — ouverture par l'anneau ou le profil de l'auteur

    /// Le lecteur ouvert sur un AUTEUR relit la story qu'il montre par la même
    /// relecture que `StoryDoor` : compteur servi, mon j'aime reconnu.
    func test_servedReread_ofTheStoryAnAuthorOpenedOn_servesItsCountAndMyLike() async throws {
        trayHoldsTheStoryUnliked()
        mockStoryService.fetchPostResult = .success(Self.servedStory(likes: 5, mine: ["❤️"]))

        await StoryServedReread(tray: sut, stories: mockStoryService, myId: { "viewer-me" },
                                pendingLike: { _ in nil }).reread(postId: Self.storyId)

        let story = try XCTUnwrap(trayStory())
        XCTAssertEqual(story.reactionCount, 5)
        XCTAssertTrue(story.currentUserHasReacted)
    }

    func test_entryStoryId_followsTheRuleTheReaderOpensOn() {
        let seen = makeStoryItem(id: "a", isViewed: true)
        let group = makeStoryGroup(userId: Self.authorId, stories: [seen, makeStoryItem(id: "b"), makeStoryItem(id: "c")])

        XCTAssertEqual(StoryViewerContainer.entryStoryId(of: group, initialStoryIndex: 0, startAtFirstUnviewed: true), "b",
                       "l'anneau ouvre la première non vue")
        XCTAssertEqual(StoryViewerContainer.entryStoryId(of: group, initialStoryIndex: 0, startAtFirstUnviewed: false), "a")
        XCTAssertEqual(StoryViewerContainer.entryStoryId(of: group, initialStoryIndex: 2, startAtFirstUnviewed: true), "c",
                       "l'index demandé l'emporte")
        XCTAssertEqual(StoryViewerContainer.entryStoryId(of: group, initialStoryIndex: 9, startAtFirstUnviewed: true), "b",
                       "un index hors bornes retombe à 0, comme StoryViewerScope.storyIndex : le lecteur montre la première non vue")
        XCTAssertEqual(StoryViewerContainer.entryStoryId(of: group, initialStoryIndex: 9, startAtFirstUnviewed: false), "a")
    }

    /// Mon propre groupe est filtré par `StoryViewerScope.liveOnly` avant le
    /// lecteur : la story relue est celle du groupe MONTRÉ, jamais une archive.
    func test_entryStoryId_readsTheScopedGroupTheReaderShows() {
        let group = makeStoryGroup(userId: Self.authorId,
                                   stories: [makeStoryItem(id: "a"), makeStoryItem(id: "b"), makeStoryItem(id: "c")])
        let live = group.with(stories: Array(group.stories.dropFirst()))

        XCTAssertEqual(StoryViewerContainer.entryStoryId(of: group, scoped: live, initialStoryIndex: 0,
                                                         startAtFirstUnviewed: false), "b")
        XCTAssertEqual(StoryViewerContainer.entryStoryId(of: group, scoped: live, initialStoryIndex: 2,
                                                         startAtFirstUnviewed: false), "c")
        XCTAssertEqual(StoryViewerContainer.entryStoryId(of: group, scoped: live, initialStoryIndex: 1,
                                                         startAtFirstUnviewed: false), "b")
    }

    /// Les deux sorties « groupe déjà là » de `ensureGroupAvailable` — le tray
    /// et le cache — relisent la story d'entrée ; une ouverture qui nomme sa
    /// story (`postId`) ne se relit pas deux fois.
    func test_container_rereadsTheEntryStory_whenItOpensOnAnAuthor() throws {
        let source = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Stories/Views/StoryViewerContainer.swift"))
        let ensure = try XCTUnwrap(source.range(of: "private func ensureGroupAvailable(uid: String) async {"))
        let end = try XCTUnwrap(source.range(of: "private func retryFetch", range: ensure.upperBound..<source.endIndex))
        let body = String(source[ensure.upperBound..<end.lowerBound])
        XCTAssertEqual(body.components(separatedBy: "await rereadEntryStory(uid: uid)").count - 1, 2,
                       "le tray chaud et le cache relisent la story d'entrée")
        let reread = try XCTUnwrap(source.range(of: "private func rereadEntryStory(uid: String) async {"))
        let tail = String(source[reread.upperBound...].prefix(900))
        XCTAssertTrue(tail.contains("guard postId == nil"), "une story nommée est déjà relue par sa porte")
        XCTAssertTrue(tail.contains("StoryServedReread(tray: viewModel).reread(postId: storyId)"))
    }
}
