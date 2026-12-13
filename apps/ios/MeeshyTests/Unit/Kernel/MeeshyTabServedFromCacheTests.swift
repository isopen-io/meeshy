import XCTest
@testable import Meeshy
import MeeshySDK

/// L'onglet Meeshy du panneau, servi depuis le cache (#23181) : ce qui a déjà été lu revient AU PREMIER RENDU
/// (sans squelette ni bloc vide), une relecture de moins de quelques minutes ne repart pas, et une page qui
/// rend vide ou le même curseur ne relance pas la pagination.
@MainActor
final class MeeshyTabServedFromCacheTests: XCTestCase {

    // MARK: - La fraîcheur

    func test_freshness_withinTheWindow_isFresh_andNeverWithoutAReading() {
        let read = Date(timeIntervalSince1970: 1_000)
        XCTAssertFalse(SourcesFreshness.isFresh(refreshedAt: nil, now: read))
        XCTAssertTrue(SourcesFreshness.isFresh(refreshedAt: read, now: read.addingTimeInterval(SourcesFreshness.window - 1)))
        XCTAssertFalse(SourcesFreshness.isFresh(refreshedAt: read, now: read.addingTimeInterval(SourcesFreshness.window)))
        XCTAssertFalse(SourcesFreshness.isFresh(refreshedAt: read, now: read.addingTimeInterval(-1)),
                       "une horloge qui recule ne fige pas la liste")
        XCTAssertGreaterThanOrEqual(SourcesFreshness.window, 60)
        XCTAssertLessThanOrEqual(SourcesFreshness.window, 600, "« quelques minutes », pas une heure")
    }

    // MARK: - La pagination

    func test_followingCursor_emptyPageOrSameCursor_endsThePagination() {
        XCTAssertEqual(ScenePages.followingCursor(requested: "c1", served: "c2", pageCount: 3), "c2")
        XCTAssertEqual(ScenePages.followingCursor(requested: nil, served: "c1", pageCount: 3), "c1")
        XCTAssertNil(ScenePages.followingCursor(requested: "c1", served: "c1", pageCount: 3), "le même curseur bouclerait")
        XCTAssertNil(ScenePages.followingCursor(requested: "c1", served: "c2", pageCount: 0), "une page vide n'annonce rien")
        XCTAssertNil(ScenePages.followingCursor(requested: "c1", served: nil, pageCount: 3))
    }

    func test_scenes_loadMore_sameCursorServedBack_stopsAndNeverAsksAgain() async throws {
        let calls = SceneCallCount()
        let model = SceneSourceModel(page: { _, _, cursor in
            await calls.note()
            return cursor == nil ? ([try Self.media("a", day: 9)], "c1") : ([try Self.media("b", day: 3)], "c1")
        }, cache: SceneMediaCache(), owner: { "me" })

        await model.show([.story])
        await model.loadMore()
        XCTAssertFalse(model.hasMore, "le serveur a rendu le curseur demandé : il n'y a pas de suite")
        await model.loadMore()

        let count = await calls.count
        XCTAssertEqual(count, 2, "la sentinelle qui réapparaît ne relit plus la même page")
        XCTAssertEqual(model.phase.items.map(\.id), ["a", "b"])
    }

    func test_scenes_firstPageEmpty_announcesNoMore() async {
        let model = SceneSourceModel(page: { _, _, _ in ([], "c1") }, cache: SceneMediaCache(), owner: { "me" })
        await model.show([.story])
        XCTAssertFalse(model.hasMore)
    }

    // MARK: - Les scènes : premier rendu et relecture

    func test_scenes_primedModel_servesTheMemoryBeforeTheFirstRender() throws {
        let cache = SceneMediaCache()
        cache.store([try Self.media("s")], kinds: [.story], owner: "me")

        let model = SceneSourceModel.primed([.story], cache: cache, owner: { "me" })

        XCTAssertEqual(model.phase.items.map(\.id), ["s"], "aucun squelette au remontage : la mémoire est là")
        XCTAssertEqual(model.months.first?.sections.map(\.id), ["ps"])
    }

    func test_scenes_primedModel_withoutMemory_waitsInLoading() {
        let model = SceneSourceModel.primed([.story], cache: SceneMediaCache(), owner: { "me" })
        guard case .loading = model.phase else { return XCTFail("sans cache, le squelette") }
    }

    func test_scenes_reopenedWithinTheWindow_servesTheCache_withoutTheNetwork() async throws {
        let cache = SceneMediaCache()
        let calls = SceneCallCount()
        let clock = MeeshyTabClock(Date(timeIntervalSince1970: 10_000))
        let fetch: SceneSourceModel.PageFetch = { _, _, _ in await calls.note(); return ([try Self.media("s")], nil) }
        await SceneSourceModel(page: fetch, cache: cache, owner: { "me" }, now: clock.read).show([.story])

        clock.advance(SourcesFreshness.window - 5)
        let reopened = SceneSourceModel(page: fetch, cache: cache, owner: { "me" }, now: clock.read)
        await reopened.show([.story])

        let count = await calls.count
        XCTAssertEqual(count, 1, "une relecture de moins de quelques minutes ne repart pas")
        XCTAssertEqual(reopened.phase.items.map(\.id), ["s"])
    }

    func test_scenes_reopenedAfterTheWindow_rereads() async throws {
        let cache = SceneMediaCache()
        let calls = SceneCallCount()
        let clock = MeeshyTabClock(Date(timeIntervalSince1970: 10_000))
        let fetch: SceneSourceModel.PageFetch = { _, _, _ in await calls.note(); return ([try Self.media("s")], nil) }
        await SceneSourceModel(page: fetch, cache: cache, owner: { "me" }, now: clock.read).show([.story])

        clock.advance(SourcesFreshness.window + 1)
        await SceneSourceModel(page: fetch, cache: cache, owner: { "me" }, now: clock.read).show([.story])

        let count = await calls.count
        XCTAssertEqual(count, 2)
    }

    func test_scenes_freshnessIsPerAccount_andForgottenAtLogout() async throws {
        let cache = SceneMediaCache()
        let calls = SceneCallCount()
        let fetch: SceneSourceModel.PageFetch = { _, _, _ in await calls.note(); return ([try Self.media("s")], nil) }
        await SceneSourceModel(page: fetch, cache: cache, owner: { "me" }).show([.story])
        await SceneSourceModel(page: fetch, cache: cache, owner: { "other" }).show([.story])
        await cache.purge()
        await SceneSourceModel(page: fetch, cache: cache, owner: { "me" }).show([.story])

        let count = await calls.count
        XCTAssertEqual(count, 3)
    }

    func test_scenes_retry_alwaysRereads_evenWhenFresh() async throws {
        let calls = SceneCallCount()
        let model = SceneSourceModel(page: { _, _, _ in await calls.note(); return ([try Self.media("s")], nil) },
                                     cache: SceneMediaCache(), owner: { "me" })
        await model.show([.story])
        await model.reload()

        let count = await calls.count
        XCTAssertEqual(count, 2, "« Réessayer » est une demande explicite")
    }

    // MARK: - Les conversations : premier rendu

    func test_conversations_primedModel_servesTheLastListingAtTheFirstRender() async {
        let memo = ConversationSourceMemo()
        let store = FakeConversationSourceStore()
        await store.seed([Self.item("a")], key: ConversationSourceKey(owner: "me", family: .documents, query: ""), stale: false)
        let first = ConversationSourceModel(fetch: { _ in [] }, store: store, owner: { "me" }, memo: memo)
        await first.search(query: "", family: .documents, debounced: false)

        let remounted = ConversationSourceModel.primed(family: .documents, store: store, owner: { "me" }, memo: memo)

        XCTAssertEqual(remounted.phase.items.map(\.id), ["a"], "ni bloc vide ni squelette au remontage")
    }

    func test_conversations_primedModel_otherAccount_seesNothing() async {
        let memo = ConversationSourceMemo()
        let store = FakeConversationSourceStore()
        await store.seed([Self.item("a")], key: ConversationSourceKey(owner: "me", family: .documents, query: ""), stale: false)
        await ConversationSourceModel(fetch: { _ in [] }, store: store, owner: { "me" }, memo: memo)
            .search(query: "", family: .documents, debounced: false)

        let other = ConversationSourceModel.primed(family: .documents, store: store, owner: { "bob" }, memo: memo)
        guard case .loading = other.phase else { return XCTFail("un autre compte ne lit pas la liste du précédent") }

        memo.purge()
        let afterLogout = ConversationSourceModel.primed(family: .documents, store: store, owner: { "me" }, memo: memo)
        guard case .loading = afterLogout.phase else { return XCTFail("la déconnexion vide la mémoire") }
    }

    func test_conversations_familyChange_servesTheMemoOfTheNewFamily_withoutSkeleton() async {
        let memo = ConversationSourceMemo()
        let store = FakeConversationSourceStore()
        await store.seed([Self.item("doc")], key: ConversationSourceKey(owner: "me", family: .documents, query: ""), stale: false)
        await store.seed([Self.item("son", mime: "audio/mp4")], key: ConversationSourceKey(owner: "me", family: .audios, query: ""), stale: true)
        let gate = CountedConversationGate()
        let model = ConversationSourceModel(fetch: { _ in try await gate.serve() }, store: store, owner: { "me" }, memo: memo)
        let warm = Task { await model.search(query: "", family: .audios, debounced: false) }
        await gate.waitUntilAsked(count: 1)
        await gate.release(with: [Self.item("son", mime: "audio/mp4")])
        await warm.value
        await model.search(query: "", family: .documents, debounced: false)
        XCTAssertEqual(model.phase.items.map(\.id), ["doc"])

        let switching = Task { await model.search(query: "", family: .audios, debounced: false) }
        await gate.waitUntilAsked(count: 2)
        XCTAssertEqual(model.phase.items.map(\.id), ["son"], "la puce rouverte se peint depuis la mémoire, sans squelette")
        await gate.release(with: [Self.item("son", mime: "audio/mp4")])
        await switching.value
    }

    // MARK: - Les fichiers déjà passés par Meeshy

    func test_files_refresh_withinTheWindow_doesNotRereadTheBase() async {
        let reads = FilesReadCount()
        let clock = MeeshyTabClock(Date(timeIntervalSince1970: 10_000))
        let model = ComposerRecentFilesModel(read: { await reads.note(); return [] }, now: clock.read)

        await model.refresh()
        clock.advance(SourcesFreshness.window - 1)
        await model.refresh()
        var count = await reads.count
        XCTAssertEqual(count, 1, "rouvrir l'onglet ne relit pas la base à chaque apparition")

        clock.advance(2)
        await model.refresh()
        count = await reads.count
        XCTAssertEqual(count, 2)
    }

    // MARK: - Fabriques

    nonisolated private static func media(_ id: String, day: Int = 2) throws -> KernelService.SceneMedia {
        let json = """
        {"id":"\(id)","mimeType":"image/jpeg","fileUrl":"/f/\(id)","thumbnailUrl":null,"thumbHash":null,
         "width":null,"height":null,"duration":null,"fileSize":null,"originalName":null,
         "origin":{"postId":"p\(id)","type":"STORY","createdAt":"2026-12-\(String(format: "%02d", day))T10:00:00Z",
                   "mediaIndex":0,"mediaCount":1}}
        """
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try decoder.decode(KernelService.SceneMedia.self, from: Data(json.utf8))
    }

    nonisolated private static func item(_ id: String, mime: String = "application/pdf") -> ConversationSourceView.Item {
        ConversationSourceView.Item(id: id, originalName: "\(id).pdf", mimeType: mime, fileUrl: "/f/\(id)",
                                    thumbnailUrl: nil, thumbHash: nil, uploadedBy: nil, createdAt: nil,
                                    senderName: nil, conversationTitle: nil)
    }
}

private actor SceneCallCount {
    private(set) var count = 0
    func note() { count += 1 }
}

private actor CountedConversationGate {
    private var asked = 0
    private var pending: CheckedContinuation<[ConversationSourceView.Item], Error>?

    func serve() async throws -> [ConversationSourceView.Item] {
        try await withCheckedThrowingContinuation { continuation in
            pending = continuation
            asked += 1
        }
    }

    func waitUntilAsked(count: Int) async {
        let deadline = ContinuousClock.now + .seconds(2)
        while asked < count, ContinuousClock.now < deadline { try? await Task.sleep(for: .milliseconds(5)) }
    }

    func release(with items: [ConversationSourceView.Item]) {
        pending?.resume(returning: items)
        pending = nil
    }
}

private actor FilesReadCount {
    private(set) var count = 0
    func note() { count += 1 }
}

/// Une horloge que le témoin avance ; lue depuis les modèles, hors de toute tâche.
private final class MeeshyTabClock: @unchecked Sendable {
    private let lock = NSLock()
    private var current: Date

    init(_ start: Date) { current = start }

    var read: @Sendable () -> Date { { [self] in lock.withLock { current } } }

    func advance(_ seconds: TimeInterval) { lock.withLock { current = current.addingTimeInterval(seconds) } }
}
