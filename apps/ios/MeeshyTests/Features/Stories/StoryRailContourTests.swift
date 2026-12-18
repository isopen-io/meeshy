import XCTest
import Combine
@testable import Meeshy
@testable import MeeshySDK

/// **Les effets du rail de la story** (directive porteur 2026-10-01) : « remettre
/// dans la lecture des story les effets qu'il y avait sur l'icône son, le cœur […]
/// ainsi que le contour du cœur sur tous les autres éléments lorsqu'on a commenté,
/// partagé etc. »
///
/// Le chrome commun (#8878, 19b9d089) les avait remplacés par une simple teinte
/// indigo du glyphe. Ces témoins épinglent la LOI pure — quelle action reçoit quel
/// contour — et la mémoire de session des gestes que la passerelle ne sert pas.
@MainActor
final class StoryRailContourTests: XCTestCase {

    private func contour(_ action: StoryRailEmphasisAction,
                         live: StoryRailContour.Live = .init(),
                         participation: StoryViewerParticipation = .none) -> StoryRailContour {
        StoryRailContour.resolve(action, live: live, participation: participation)
    }

    // MARK: - Le son et le cœur

    func test_resolve_soundOn_isLive_soundMuted_isNone() {
        XCTAssertEqual(contour(.sound, live: .init(soundOn: true)), .live)
        XCTAssertEqual(contour(.sound, live: .init(soundOn: false)), .none)
    }

    func test_resolve_heartReacted_takesTheAuthorRing() {
        XCTAssertEqual(contour(.react, participation: .init(hasReacted: true)), .participated)
    }

    func test_resolve_heartBarOpenWithoutReaction_isLive() {
        XCTAssertEqual(contour(.react, live: .init(reactionBarOpen: true)), .live)
    }

    /// L'anneau de l'auteur DIT quelque chose de durable ; l'indigo seulement « en ce
    /// moment ». Un cœur posé dont la barre est rouverte garde son anneau.
    func test_resolve_heartReactedAndBarOpen_keepsTheAuthorRing() {
        XCTAssertEqual(contour(.react,
                               live: .init(reactionBarOpen: true),
                               participation: .init(hasReacted: true)), .participated)
    }

    // MARK: - L'anneau du cœur sur chaque geste fait

    func test_resolve_commented_ringsComments() {
        XCTAssertEqual(contour(.comments, participation: .init(hasCommented: true)), .participated)
        XCTAssertEqual(contour(.comments, live: .init(commentsOpen: true)), .live)
        XCTAssertEqual(contour(.comments), .none)
    }

    func test_resolve_sent_ringsForward_only() {
        let sent = StoryViewerParticipation(hasSent: true)
        XCTAssertEqual(contour(.forward, participation: sent), .participated)
        XCTAssertEqual(contour(.repost, participation: sent), .none)
        XCTAssertEqual(contour(.comments, participation: sent), .none)
    }

    func test_resolve_reposted_ringsRepost() {
        XCTAssertEqual(contour(.repost, participation: .init(hasReposted: true)), .participated)
    }

    func test_resolve_nothingDone_nothingOpen_noContourAnywhere() {
        for action in StoryRailEmphasisAction.allCases {
            XCTAssertEqual(contour(action), .none, "\(action) ne doit rien dessiner sans geste ni ouverture")
        }
    }

    func test_resolve_languagesOpen_isLive() {
        XCTAssertEqual(contour(.translations, live: .init(languagesOpen: true)), .live)
    }

    // MARK: - La mémoire de session

    func test_store_note_retainsTheMark_forItsStoryOnly() {
        let store = StoryViewerParticipationStore()
        store.note(.commented, storyId: "st-1")

        XCTAssertTrue(store.participation(for: "st-1", hasReacted: false).hasCommented)
        XCTAssertFalse(store.participation(for: "st-2", hasReacted: false).hasCommented)
    }

    /// Les marques (commenté, envoyé, republié) appartiennent au compte qui a
    /// fait le geste : elles survivaient à la déconnexion, et le compte suivant
    /// voyait les contours du précédent sur les stories qu'ils partagent.
    func test_store_resetForLogout_forgetsEveryMark() {
        let store = StoryViewerParticipationStore()
        store.note(.commented, storyId: "st-1")
        store.resetForLogout()
        XCTAssertFalse(store.participation(for: "st-1", hasReacted: false).hasCommented)
    }

    func test_logoutTeardown_resetsStoryParticipation() throws {
        let source = try AppSourceGuard.unit("Meeshy/Core/DependencyContainer.swift")
        XCTAssertTrue(source.contains("StoryViewerParticipationStore.shared.resetForLogout()"))
    }

    func test_store_participation_carriesTheServedReaction() {
        let store = StoryViewerParticipationStore()
        XCTAssertTrue(store.participation(for: "st-1", hasReacted: true).hasReacted)
        XCTAssertEqual(store.participation(for: nil, hasReacted: false), .none)
    }

    func test_store_noteTwice_publishesOnce() {
        let store = StoryViewerParticipationStore()
        var publications = 0
        let subscription = store.objectWillChange.sink { publications += 1 }
        store.note(.sent, storyId: "st-1")
        store.note(.sent, storyId: "st-1")
        subscription.cancel()

        XCTAssertEqual(publications, 1, "un geste déjà noté ne redessine aucun rail")
    }

    func test_store_emptyStoryId_isIgnored() {
        let store = StoryViewerParticipationStore()
        store.note(.reposted, storyId: "")
        XCTAssertTrue(store.marks.isEmpty)
    }
}

/// **Le marque-page du lecteur de stories** (#22636) — comme au fil et aux réels :
/// état servi, bascule optimiste, file durable de l'écrivain du fil, retour arrière.
@MainActor
final class StoryBookmarkStoreTests: XCTestCase {

    @MainActor
    private final class SpyWriter: StoryBookmarkWriting {
        var writes: [(bookmarked: Bool, postId: String)] = []
        var rejections: [@MainActor () -> Void] = []
        var rejectsImmediately = false

        func write(bookmarked: Bool, postId: String, post: FeedPost?, onRejected: @escaping @MainActor () -> Void) async {
            writes.append((bookmarked, postId))
            if rejectsImmediately { onRejected() } else { rejections.append(onRejected) }
        }
    }

    private func makeSUT(pending: [String: Bool] = [:]) -> (StoryBookmarkStore, SpyWriter) {
        let writer = SpyWriter()
        let store = StoryBookmarkStore(writer: writer, pendingFlags: { pending },
                                       serverEvents: Empty<SocketPostBookmarkedData, Never>().eraseToAnyPublisher())
        return (store, writer)
    }

    private func makeStory(id: String = "6aa868a7d5f0ce06898b8401", bookmarked: Bool? = nil, count: Int? = nil) -> StoryItem {
        var story = StoryItem(id: id)
        story.isBookmarkedByMe = bookmarked
        story.bookmarkCount = count
        return story
    }

    private func settle() async {
        for _ in 0..<5 { await Task.yield() }
    }

    // MARK: - La loi

    func test_resolve_olderPayload_isNotBookmarked_zero() {
        XCTAssertEqual(StoryBookmarkState.resolve(servedBookmarked: nil, servedCount: nil, intent: nil),
                       StoryBookmarkState(isBookmarked: false, count: 0))
    }

    func test_resolve_intentDiffersFromServed_movesTheCountOnce() {
        XCTAssertEqual(StoryBookmarkState.resolve(servedBookmarked: false, servedCount: 2, intent: true),
                       StoryBookmarkState(isBookmarked: true, count: 3))
        XCTAssertEqual(StoryBookmarkState.resolve(servedBookmarked: true, servedCount: 0, intent: false),
                       StoryBookmarkState(isBookmarked: false, count: 0))
    }

    func test_resolve_intentAlreadyServed_isNotCountedTwice() {
        XCTAssertEqual(StoryBookmarkState.resolve(servedBookmarked: true, servedCount: 4, intent: true),
                       StoryBookmarkState(isBookmarked: true, count: 4))
    }

    func test_resolve_liveCount_isAuthoritative() {
        XCTAssertEqual(StoryBookmarkState.resolve(servedBookmarked: false, servedCount: 2, intent: true, liveCount: 9),
                       StoryBookmarkState(isBookmarked: true, count: 9))
    }

    // MARK: - La bascule

    func test_toggle_showsTheBookmarkAtOnce_andWritesThroughTheQueue() async {
        let (store, writer) = makeSUT()
        let story = makeStory(bookmarked: false, count: 1)

        store.toggle(story)

        XCTAssertEqual(store.state(for: story), StoryBookmarkState(isBookmarked: true, count: 2))
        await settle()
        XCTAssertEqual(writer.writes.map(\.bookmarked), [true])
        XCTAssertEqual(writer.writes.map(\.postId), [story.id])
    }

    func test_toggle_servedBookmark_removesIt() async {
        let (store, writer) = makeSUT()
        let story = makeStory(bookmarked: true, count: 3)

        store.toggle(story)

        XCTAssertEqual(store.state(for: story), StoryBookmarkState(isBookmarked: false, count: 2))
        await settle()
        XCTAssertEqual(writer.writes.map(\.bookmarked), [false])
    }

    func test_toggle_rejected_rollsBack() async {
        let (store, writer) = makeSUT()
        writer.rejectsImmediately = true
        let story = makeStory(bookmarked: false, count: 1)

        store.toggle(story)
        await settle()

        XCTAssertEqual(store.state(for: story), StoryBookmarkState(isBookmarked: false, count: 1))
    }

    func test_toggle_pendingStory_writesNothing() async {
        let (store, writer) = makeSUT()
        let story = makeStory(id: "pending_abc#0")

        store.toggle(story)
        await settle()

        XCTAssertTrue(writer.writes.isEmpty)
        XCTAssertFalse(store.state(for: story).isBookmarked)
    }

    // MARK: - La file en route et le temps réel

    func test_absorbPending_reappliesAQueuedBookmark_overAStaleServedState() async {
        let story = makeStory(bookmarked: false, count: 0)
        let (store, _) = makeSUT(pending: [story.id: true])

        await store.absorbPendingBookmarks()

        XCTAssertEqual(store.state(for: story), StoryBookmarkState(isBookmarked: true, count: 1))
    }

    func test_absorbPending_doesNotOverrideAGestureTakenHere() async {
        let story = makeStory(bookmarked: false, count: 0)
        let (store, _) = makeSUT(pending: [story.id: false])
        store.toggle(story)

        await store.absorbPendingBookmarks()

        XCTAssertTrue(store.state(for: story).isBookmarked)
    }

    func test_applyServer_absoluteCount_thenToggle_movesFromIt() async {
        let (store, _) = makeSUT()
        let story = makeStory(bookmarked: false, count: 0)

        store.applyServer(postId: story.id, bookmarked: true, bookmarkCount: 5)
        XCTAssertEqual(store.state(for: story), StoryBookmarkState(isBookmarked: true, count: 5))

        store.toggle(story)
        XCTAssertEqual(store.state(for: story), StoryBookmarkState(isBookmarked: false, count: 4))
    }

    func test_resetForLogout_forgetsIntents() {
        let (store, _) = makeSUT()
        let story = makeStory(bookmarked: false, count: 0)
        store.applyServer(postId: story.id, bookmarked: true, bookmarkCount: 1)

        store.resetForLogout()

        XCTAssertEqual(store.state(for: story), StoryBookmarkState(isBookmarked: false, count: 0))
    }

    func test_logoutTeardown_resetsStoryBookmarks() throws {
        let source = try AppSourceGuard.unit("Meeshy/Core/DependencyContainer.swift")
        XCTAssertTrue(source.contains("StoryBookmarkStore.shared.resetForLogout()"))
    }

    // MARK: - Le rail

    func test_railPlan_offersTheBookmark_toEveryReader_butNotToAPendingStory() {
        let reader = StoryActionRailPlan.resolve(isOwnStory: false, canReply: true, isPublicStory: true,
                                                 hasAudibleSound: false, commentCount: 0, hasTranslatableContent: false)
        let author = StoryActionRailPlan.resolve(isOwnStory: true, canReply: false, isPublicStory: true,
                                                 hasAudibleSound: false, commentCount: 0, hasTranslatableContent: false)
        let pending = StoryActionRailPlan.resolve(isOwnStory: true, canReply: false, isPublicStory: true,
                                                  hasAudibleSound: false, commentCount: 0, hasTranslatableContent: false,
                                                  isPending: true)
        XCTAssertTrue(reader.showsBookmark)
        XCTAssertTrue(author.showsBookmark)
        XCTAssertFalse(pending.showsBookmark)
    }

    func test_sidebar_mountsTheBookmark_afterReply_beforeForward() throws {
        let source = try AppSourceGuard.unit("Meeshy/Features/Stories/Views/StoryViewerView+Sidebar.swift")
        let reply = try XCTUnwrap(source.range(of: "            replyButton\n"))
        let bookmark = try XCTUnwrap(source.range(of: "            bookmarkButton\n"))
        let forward = try XCTUnwrap(source.range(of: "            forwardButton\n"))
        XCTAssertLessThan(reply.lowerBound, bookmark.lowerBound)
        XCTAssertLessThan(bookmark.lowerBound, forward.lowerBound)
        XCTAssertTrue(source.contains("bookmarkStore.toggle(story)"))
    }
}
