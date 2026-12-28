import XCTest
@testable import Meeshy
import MeeshySDK

/// Le cache d'abord des origines du panneau (#23119) : la recherche dans mes conversations et mes scènes se
/// peignent depuis ce qui a déjà été servi, avant le réseau, hors ligne compris ; jamais de squelette sur un
/// cache non vide ; et les scènes se lisent page après page.
@MainActor
final class SourcesCacheFirstTests: XCTestCase {

    // MARK: - Conversations

    nonisolated private func item(_ id: String, mime: String = "application/pdf", thumb: String? = nil) -> ConversationSourceView.Item {
        ConversationSourceView.Item(id: id, originalName: "\(id).pdf", mimeType: mime, fileUrl: "/f/\(id)",
                                    thumbnailUrl: thumb, thumbHash: nil, uploadedBy: nil, createdAt: nil,
                                    senderName: nil, conversationTitle: nil)
    }

    func test_conversations_cachedFamily_isServedBeforeTheNetwork_withoutSkeleton() async {
        let store = FakeConversationSourceStore()
        await store.seed([item("a")], key: ConversationSourceKey(owner: "me", family: .documents, query: ""), stale: true)
        let gate = ConversationFetchGate()
        let model = ConversationSourceModel(fetch: { _ in try await gate.serve() }, store: store, owner: { "me" })

        let search = Task { await model.search(query: "", family: .documents, debounced: false) }
        await gate.waitUntilAsked()
        XCTAssertEqual(model.phase.items.map(\.id), ["a"], "le cache se peint avant la relecture, sans squelette")
        await gate.release(with: [item("a"), item("b")])
        await search.value

        XCTAssertEqual(model.phase.items.map(\.id), ["a", "b"])
        let saved = await store.saved(ConversationSourceKey(owner: "me", family: .documents, query: ""))
        XCTAssertEqual(saved?.map(\.id), ["a", "b"], "la réponse du réseau remplace le cache")
    }

    func test_conversations_offline_keepsTheCachedFamily() async {
        let store = FakeConversationSourceStore()
        await store.seed([item("a")], key: ConversationSourceKey(owner: "me", family: .audios, query: ""), stale: true)
        let model = ConversationSourceModel(fetch: { _ in throw URLError(.notConnectedToInternet) }, store: store, owner: { "me" })

        await model.search(query: "", family: .audios, debounced: false)

        XCTAssertEqual(model.phase.items.map(\.id), ["a"], "hors ligne, ce qui était servi reste")
    }

    func test_conversations_freshCache_isServedWithoutAskingTheNetwork() async {
        let store = FakeConversationSourceStore()
        await store.seed([item("a")], key: ConversationSourceKey(owner: "me", family: .media, query: ""), stale: false)
        let asked = ConversationAskCount()
        let model = ConversationSourceModel(fetch: { _ in await asked.note(); return [] }, store: store, owner: { "me" })

        await model.search(query: "", family: .media, debounced: false)

        XCTAssertEqual(model.phase.items.map(\.id), ["a"])
        let count = await asked.count
        XCTAssertEqual(count, 0, "un cache frais ne relit pas la passerelle")
    }

    func test_conversations_cacheIsPerAccount_andNothingIsKeptWithoutAccount() async {
        let store = FakeConversationSourceStore()
        await store.seed([item("a")], key: ConversationSourceKey(owner: "alice", family: .documents, query: ""), stale: true)
        let gate = ConversationFetchGate()
        let model = ConversationSourceModel(fetch: { _ in try await gate.serve() }, store: store, owner: { "bob" })

        let search = Task { await model.search(query: "", family: .documents, debounced: false) }
        await gate.waitUntilAsked()
        XCTAssertEqual(model.phase.items.map(\.id), [], "le cache d'un autre compte ne se sert jamais")
        await gate.release(with: [item("b")])
        await search.value

        let served = [item("z")]
        let anonymous = ConversationSourceModel(fetch: { _ in served }, store: store, owner: { nil })
        await anonymous.search(query: "", family: .documents, debounced: false)
        let kept = await store.saveCount
        XCTAssertEqual(kept, 1, "sans compte, rien ne se garde")
    }

    func test_conversations_memoryStore_servesAQueryAgain_andPersistsOnlyFamilyListings() async {
        let persisted = FakeConversationSourceStore()
        let store = ConversationSourceStore(persisted: persisted, memoryLimit: 2)
        let queried = ConversationSourceKey(owner: "me", family: .conversations, query: "billet")
        let listing = ConversationSourceKey(owner: "me", family: .documents, query: "")

        await store.save([item("q")], for: queried)
        await store.save([item("l")], for: listing)

        guard case .fresh(let again, _) = await store.load(queried) else { return XCTFail("la recherche se ressert") }
        XCTAssertEqual(again.map(\.id), ["q"])
        let onDiskQuery = await persisted.saved(queried)
        XCTAssertNil(onDiskQuery, "une recherche tapée ne s'écrit pas sur le disque")
        let onDiskListing = await persisted.saved(listing)
        XCTAssertEqual(onDiskListing?.map(\.id), ["l"])
    }

    func test_conversations_realDisk_keepsAFamilyListing() async {
        let key = ConversationSourceKey(owner: "test-\(UUID().uuidString)", family: .documents, query: "")
        await ConversationSourceDisk().save([item("a")], for: key)
        let cached = await ConversationSourceDisk().load(key)
        XCTAssertEqual(cached.snapshot()?.map(\.id), ["a"], "la famille listée revient du disque chiffré")
    }

    func test_conversations_rowThumbnail_onlyForImagesAndVideosThatHaveOne() {
        XCTAssertEqual(ConversationSourceThumb.address(of: item("p", mime: "image/jpeg", thumb: "/t/p")), "/t/p")
        XCTAssertEqual(ConversationSourceThumb.address(of: item("v", mime: "video/mp4", thumb: "/t/v")), "/t/v")
        XCTAssertNil(ConversationSourceThumb.address(of: item("v", mime: "video/mp4")), "un .mp4 ne se décode pas en image")
        XCTAssertNil(ConversationSourceThumb.address(of: item("d", thumb: "/t/d")))
    }

    // MARK: - Les conversations verrouillées (#26286)

    nonisolated private func piece(_ id: String, in conversation: String?) -> ConversationSourceView.Item {
        var made = item(id)
        made.conversationId = conversation
        return made
    }

    private func makeModel(_ locks: LocksDouble, store: FakeConversationSourceStore? = nil,
                           pages: @escaping ConversationSourceModel.FetchPage) -> ConversationSourceModel {
        ConversationSourceModel(fetchPage: pages, store: store ?? FakeConversationSourceStore(), owner: { "me" }, locks: { locks.value }, notificationCenter: locks.center)
    }

    /// Chaque puce qui cherche dans mes conversations, avec et sans texte.
    func test_lockedConversation_isInNoServedChip_norInItsSearch() async {
        let served = [piece("secret", in: "verrou"), piece("a", in: "ouverte")]
        for (family, query) in [(MeeshySpaceFilter.media, ""), (.audios, ""), (.documents, ""), (.conversations, "bill"), (.documents, "bill")] {
            let store = FakeConversationSourceStore()
            let model = makeModel(LocksDouble(ids: ["verrou"]), store: store) { _ in .init(items: served, next: nil) }
            await model.search(query: query, family: family, debounced: false)
            XCTAssertEqual(model.phase.items.map(\.id), ["a"], "\(family.rawValue) « \(query) »")
            let saved = await store.saved(ConversationSourceKey(owner: "me", family: family, query: query))
            XCTAssertEqual(saved?.map(\.id), ["a"], "\(family.rawValue) : le cache n'en garde rien")
        }
    }

    /// Le cache d'avant le verrou, frais ou vieilli, et la mémoire du premier rendu.
    func test_lockedSince_theCacheAndTheMemo_neverShowIt() async {
        let key = ConversationSourceKey(owner: "me", family: .documents, query: "")
        let kept = [piece("secret", in: "verrou"), piece("ancien", in: nil), piece("a", in: "ouverte")]
        for stale in [true, false] {
            let store = FakeConversationSourceStore()
            await store.seed(kept, key: key, stale: stale)
            let model = makeModel(LocksDouble(ids: ["verrou"]), store: store) { _ in throw URLError(.notConnectedToInternet) }
            await model.search(query: "", family: .documents, debounced: false)
            XCTAssertEqual(model.phase.items.map(\.id), ["a"], stale ? "vieilli" : "frais")
        }
        let memo = ConversationSourceMemo()
        memo.keep(kept, for: key)
        let locks = ConversationContentLocks(isKnown: true, ids: ["verrou"])
        let primed = ConversationSourceModel.primed(family: .documents, store: FakeConversationSourceStore(), owner: { "me" }, memo: memo, locks: { locks })
        XCTAssertEqual(primed.phase.items.map(\.id), ["a"], "au premier rendu")
    }

    /// Une page entière de la conversation verrouillée : la suivante se lit, l'écran ne dit pas « rien ».
    func test_aWholeLockedPage_readsTheNextOne() async {
        let asked = CursorLog()
        let locked = piece("secret", in: "verrou"), open = piece("a", in: "ouverte")
        let model = makeModel(LocksDouble(ids: ["verrou"])) { query in
            await asked.note(query.first { $0.name == "cursor" }?.value)
            return query.contains { $0.name == "cursor" } ? .init(items: [open], next: nil) : .init(items: [locked], next: "suite")
        }
        await model.search(query: "", family: .documents, debounced: false)
        XCTAssertEqual(model.phase.items.map(\.id), ["a"])
        let cursors = await asked.cursors
        XCTAssertEqual(cursors, [nil, "suite"])
    }

    /// La première page suffit quand rien n'y est caché.
    func test_nothingLocked_asksOnePageOnly() async {
        let asked = CursorLog()
        let open = piece("a", in: "ouverte")
        let model = makeModel(LocksDouble(ids: ["verrou"])) { query in
            await asked.note(query.first { $0.name == "cursor" }?.value)
            return .init(items: [open], next: "suite")
        }
        await model.search(query: "", family: .documents, debounced: false)
        let cursors = await asked.cursors
        XCTAssertEqual(cursors, [nil])
    }

    /// Page après page de verrouillé, sans fin : on s'arrête, et l'écran propose de réessayer au lieu de dire « rien ».
    func test_endlessLockedPages_stop_withoutConcludingNothing() async {
        let asked = CursorLog()
        let locked = piece("secret", in: "verrou")
        let model = makeModel(LocksDouble(ids: ["verrou"])) { _ in
            await asked.note(nil)
            return .init(items: [locked], next: "encore")
        }
        await model.search(query: "", family: .documents, debounced: false)
        let count = await asked.cursors.count
        XCTAssertEqual(count, ConversationSourceModel.mostPages)
        guard case .failed = model.phase else { return XCTFail("\(model.phase)") }
    }

    func test_locksNotReadYet_neitherShowsNorConcludes_thenServes() async throws {
        let locks = LocksDouble(ids: [], isKnown: false)
        let served = [piece("secret", in: "verrou"), piece("a", in: "ouverte")]
        let model = makeModel(locks) { _ in .init(items: served, next: nil) }
        await model.search(query: "", family: .documents, debounced: false)
        guard case .loading = model.phase else { return XCTFail("\(model.phase)") }
        XCTAssertFalse(model.answers(query: "", family: .documents))

        locks.set(["verrou"])
        for _ in 0..<400 where model.phase.items.isEmpty { try await Task.sleep(for: .milliseconds(5)) }
        XCTAssertEqual(model.phase.items.map(\.id), ["a"])
    }

    func test_lockingAConversation_removesItsRowsAtOnce_andTheTouchRereadsTheLock() async {
        let locks = LocksDouble(ids: [])
        let served = [piece("secret", in: "verrou"), piece("a", in: "ouverte")]
        let model = makeModel(locks) { _ in .init(items: served, next: nil) }
        await model.search(query: "", family: .documents, debounced: false)
        XCTAssertEqual(model.phase.items.count, 2)

        locks.value = ConversationContentLocks(isKnown: true, ids: ["verrou"])
        XCTAssertFalse(model.mayTake(served[0]), "avant même l'annonce")
        XCTAssertTrue(model.mayTake(served[1]))
        locks.set(["verrou"])
        XCTAssertEqual(model.phase.items.map(\.id), ["a"], "sans attendre la passerelle")
    }

    /// La passerelle dit de quelle conversation vient chaque fichier : l'app le lit.
    func test_servedItem_keepsItsConversation() throws {
        let json = #"{"id":"x","mimeType":"application/pdf","fileUrl":"/f/x","conversationId":"verrou"}"#
        XCTAssertEqual(try JSONDecoder().decode(ConversationSourceView.Item.self, from: Data(json.utf8)).conversationId, "verrou")
    }

    // MARK: - Déconnexion

    func test_logout_purgesConversationSearches_scenes_andKeptFiles_fromMemoryAndDisk() async throws {
        let persisted = FakeConversationSourceStore()
        let conversations = ConversationSourceStore(persisted: persisted)
        let typed = ConversationSourceKey(owner: "me", family: .conversations, query: "billet")
        let listing = ConversationSourceKey(owner: "me", family: .documents, query: "")
        await conversations.save([item("q")], for: typed)
        await conversations.save([item("l")], for: listing)
        let disk = FakeScenePersistence()
        let scenes = SceneMediaCache(persistence: disk)
        scenes.store([try media("s", post: "ps")], kinds: [.story], owner: "me")
        await scenes.persist(kinds: [.story], owner: "me")
        let files = FakeKeptFiles()

        await SourcesAccountCaches.purgeForLogout(conversations: conversations, scenes: scenes, files: files)

        let afterTyped = await conversations.load(typed)
        let afterListing = await conversations.load(listing)
        XCTAssertNil(afterTyped.snapshot(), "une recherche du compte sortant ne survit pas à la déconnexion")
        XCTAssertNil(afterListing.snapshot(), "ni la famille listée gardée sur le disque")
        XCTAssertNil(scenes.items(kinds: [.story], owner: "me"))
        let restored = await scenes.restore(kinds: [.story], owner: "me")
        XCTAssertNil(restored, "la liste des scènes quitte le disque avec le compte")
        let filesPurged = await files.purgeCount
        XCTAssertEqual(filesPurged, 1, "les documents gardés quittent l'appareil avec le compte")
    }

    // MARK: - Scènes : persistance et pages

    private func media(_ id: String, post: String, day: Int = 2, mime: String = "image/jpeg", thumb: String? = nil) throws -> KernelService.SceneMedia {
        let thumbJSON = thumb.map { "\"\($0)\"" } ?? "null"
        let json = """
        {"id":"\(id)","mimeType":"\(mime)","fileUrl":"/f/\(id)","thumbnailUrl":\(thumbJSON),"thumbHash":null,
         "width":null,"height":null,"duration":null,"fileSize":null,"originalName":null,
         "origin":{"postId":"\(post)","type":"STORY","createdAt":"2026-12-\(String(format: "%02d", day))T10:00:00Z",
                   "mediaIndex":0,"mediaCount":1}}
        """
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try decoder.decode(KernelService.SceneMedia.self, from: Data(json.utf8))
    }

    func test_scenes_persistedCache_isServedOnAColdStart_beforeTheNetwork() async throws {
        let disk = FakeScenePersistence()
        disk.seed([try media("s", post: "ps")], key: "me|story")
        let gate = SceneFetchGate()
        let model = SceneSourceModel(fetch: { kind, _ in try await gate.serve(kind) },
                                     cache: SceneMediaCache(persistence: disk), owner: { "me" })

        let show = Task { await model.show([.story]) }
        await gate.waitUntilAsked(.story, count: 1)
        XCTAssertEqual(model.phase.items.map(\.id), ["s"], "après un redémarrage, le disque se sert avant le réseau")
        await gate.release(.story, with: [try media("s", post: "ps"), try media("t", post: "pt")])
        await gate.drain()
        await show.value

        let written = disk.saved("me|story")
        XCTAssertEqual(written?.map(\.id), ["s", "t"])
    }

    func test_scenes_storedMedia_roundTripsThroughThePersistedForm() throws {
        let original = try media("v", post: "pv", mime: "video/mp4", thumb: "/t/v")
        let restored = try XCTUnwrap(StoredSceneMedia(original).sceneMedia)
        XCTAssertEqual(restored, original)
    }

    func test_scenes_realDisk_keepsTheListAcrossAColdStart() async throws {
        let key = "test-\(UUID().uuidString)|story"
        let disk = SceneMediaDisk()
        await disk.save([try media("s", post: "ps")], for: key)
        let cache = SceneMediaCache(persistence: SceneMediaDisk())
        let restored = await cache.restore(kinds: [.story], owner: String(key.dropLast("|story".count)))
        XCTAssertEqual(restored?.map(\.id), ["s"], "la liste gardée revient du disque chiffré")
    }

    /// #22601 — l'échec d'une route que ce serveur n'a pas n'est pas une panne : un vrai échec, lui, se relance.
    func test_scenes_failure_isAnAbsence_onlyWhenTheServerLacksTheRoute() async {
        for (offered, expected) in [(true, SourcesPhase<KernelService.SceneMedia>.failed(isOffline: false)), (false, .absent)] {
            let model = SceneSourceModel(page: { _, _, _ in throw KernelServiceError.unavailable },
                                         cache: SceneMediaCache(), owner: { "me" }, isOffered: { offered })
            await model.show([.story])
            XCTAssertEqual(model.phase, expected)
        }
    }

    func test_scenes_loadMore_appendsTheNextPage_andKeepsItInTheCache() async throws {
        let cache = SceneMediaCache()
        let first = [try media("a", post: "p1", day: 9)]
        let second = [try media("b", post: "p2", day: 3)]
        let model = SceneSourceModel(page: { _, _, cursor in
            cursor == nil ? (first, "c2") : (second, nil)
        }, cache: cache, owner: { "me" })

        await model.show([.story])
        XCTAssertTrue(model.hasMore)
        await model.loadMore()

        XCTAssertEqual(model.phase.items.map(\.id), ["a", "b"])
        XCTAssertFalse(model.hasMore, "la dernière page ne propose plus de suite")
        XCTAssertEqual(cache.items(kinds: [.story], owner: "me")?.map(\.id), ["a", "b"], "les pages lues restent en cache")
    }

    func test_scenes_revalidatedFirstPage_keepsTheOlderCachedPages() throws {
        let fresh = [try media("new", post: "pn", day: 9), try media("a", post: "p1", day: 8)]
        let cached = [try media("a", post: "p1", day: 8), try media("old", post: "po", day: 1)]
        XCTAssertEqual(ScenePages.merge(fresh: fresh, hasMore: true, cached: cached).map(\.id), ["new", "a", "old"])
        XCTAssertEqual(ScenePages.merge(fresh: fresh, hasMore: false, cached: cached).map(\.id), ["new", "a"],
                       "une première page complète fait foi : ce qu'elle n'a plus est parti")
    }

    func test_sceneTile_videoWithoutThumbnail_neverDecodesTheVideoFileAsAnImage() throws {
        XCTAssertNil(SceneTile.imageAddress(of: try media("v", post: "p", mime: "video/mp4")))
        XCTAssertEqual(SceneTile.imageAddress(of: try media("v", post: "p", mime: "video/mp4", thumb: "/t/v")), "/t/v")
        XCTAssertEqual(SceneTile.imageAddress(of: try media("i", post: "p")), "/f/i")
    }
}

// MARK: - Doublures

actor FakeConversationSourceStore: ConversationSourcePersisting {
    private var entries: [ConversationSourceKey: (items: [ConversationSourceView.Item], stale: Bool)] = [:]
    private(set) var saveCount = 0

    func seed(_ items: [ConversationSourceView.Item], key: ConversationSourceKey, stale: Bool) {
        entries[key] = (items, stale)
    }

    func saved(_ key: ConversationSourceKey) -> [ConversationSourceView.Item]? { entries[key]?.items }

    func load(_ key: ConversationSourceKey) async -> CacheResult<[ConversationSourceView.Item]> {
        guard let entry = entries[key] else { return .empty }
        return entry.stale ? .stale(entry.items, age: 600) : .fresh(entry.items, age: 1)
    }

    func save(_ items: [ConversationSourceView.Item], for key: ConversationSourceKey) async {
        saveCount += 1
        entries[key] = (items, false)
    }

    func purge() async { entries = [:] }
}

actor FakeKeptFiles: KeptFilesPurging {
    private(set) var purgeCount = 0
    func purgeKept() async { purgeCount += 1 }
}

actor ConversationFetchGate {
    private var asked = false
    private var pending: CheckedContinuation<[ConversationSourceView.Item], Error>?

    func serve() async throws -> [ConversationSourceView.Item] {
        try await withCheckedThrowingContinuation { continuation in
            pending = continuation
            asked = true
        }
    }

    /// Rend la main au plus tard après deux secondes : un modèle qui ne demande rien fait tomber le témoin.
    func waitUntilAsked() async {
        let deadline = ContinuousClock.now + .seconds(2)
        while !asked, ContinuousClock.now < deadline { try? await Task.sleep(for: .milliseconds(5)) }
    }

    func release(with items: [ConversationSourceView.Item]) {
        pending?.resume(returning: items)
        pending = nil
    }
}

private actor CursorLog {
    private(set) var cursors: [String?] = []
    func note(_ cursor: String?) { cursors.append(cursor) }
}

actor ConversationAskCount {
    private(set) var count = 0
    func note() { count += 1 }
}

/// Un disque de scènes en mémoire, verrouillé : il se lit depuis n'importe quel exécuteur, comme le vrai.
nonisolated final class FakeScenePersistence: SceneMediaPersisting, @unchecked Sendable {
    private let lock = NSLock()
    private var entries: [String: [KernelService.SceneMedia]] = [:]

    func seed(_ items: [KernelService.SceneMedia], key: String) { lock.withLock { entries[key] = items } }
    func saved(_ key: String) -> [KernelService.SceneMedia]? { lock.withLock { entries[key] } }

    @concurrent func load(_ key: String) async -> CacheResult<[KernelService.SceneMedia]> {
        guard let items = saved(key) else { return .empty }
        return .stale(items, age: 600)
    }

    @concurrent func save(_ items: [KernelService.SceneMedia], for key: String) async { seed(items, key: key) }

    @concurrent func purge() async { lock.withLock { entries = [:] } }
}
