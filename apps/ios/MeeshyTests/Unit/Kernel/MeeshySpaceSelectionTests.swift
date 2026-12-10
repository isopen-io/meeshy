import XCTest
@testable import Meeshy
import MeeshySDK

/// L'onglet Meeshy du panneau (écran P4, #22448), seconde passe : les mois, la
/// sélection numérotée qui reste dans le panneau, le cache d'abord, la réponse
/// tardive d'une puce quittée, la famille servie par la passerelle, et le
/// champ en ligne qui ne pousse plus le panneau hors de l'écran.
@MainActor
final class MeeshySpaceSelectionTests: XCTestCase {

    private func media(_ id: String, post: String, type: String = "STORY", month: Int = 12, day: Int = 2) throws -> KernelService.SceneMedia {
        let json = """
        {"id":"\(id)","mimeType":"image/jpeg","fileUrl":"/f/\(id)","thumbnailUrl":null,"thumbHash":null,
         "width":null,"height":null,"duration":null,"fileSize":null,"originalName":null,
         "origin":{"postId":"\(post)","type":"\(type)","createdAt":"2026-\(String(format: "%02d", month))-\(String(format: "%02d", day))T10:00:00Z",
                   "mediaIndex":0,"mediaCount":1}}
        """
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try decoder.decode(KernelService.SceneMedia.self, from: Data(json.utf8))
    }

    // MARK: - L'en-tête de mois (P4)

    func test_months_groupScenesByMonth_newestFirst() throws {
        let items = [try media("n", post: "p-nov", month: 11, day: 20),
                     try media("d", post: "p-dec", month: 12, day: 2),
                     try media("n2", post: "p-nov2", month: 11, day: 3)]
        let months = MeeshySpaceSections.months(items)
        XCTAssertEqual(months.count, 2)
        XCTAssertEqual(months[0].sections.map(\.id), ["p-dec"])
        XCTAssertEqual(months[1].sections.map(\.id), ["p-nov", "p-nov2"])
    }

    func test_monthTitle_startsUppercase_namesTheYear() throws {
        let month = try XCTUnwrap(MeeshySpaceSections.months([try media("n", post: "p", month: 11, day: 20)]).first)
        XCTAssertTrue(month.title.contains("2026"), month.title)
        XCTAssertEqual(month.title.first.map { String($0) }, month.title.first.map { String($0).uppercased() })
    }

    // MARK: - La sélection numérotée

    func test_tileTap_attachedTile_removesIt_evenWhileAnotherDownloads() {
        XCTAssertEqual(SourcesTileTap.resolve(key: "scene.a", attached: ["scene.a"], isBusy: true), .remove)
    }

    func test_tileTap_freeTile_joins_unlessADownloadIsInFlight() {
        XCTAssertEqual(SourcesTileTap.resolve(key: "scene.b", attached: ["scene.a"], isBusy: false), .join)
        XCTAssertEqual(SourcesTileTap.resolve(key: "scene.b", attached: ["scene.a"], isBusy: true), .busy)
    }

    func test_tileNumber_isItsRankInTheZone() {
        XCTAssertEqual(SourcesTileTap.number(of: "scene.b", attached: ["scene.a", "scene.b"]), 2)
        XCTAssertNil(SourcesTileTap.number(of: "scene.c", attached: ["scene.a"]))
    }

    func test_sourcePieceKey_rawValues_areDistinctPerOrigin() {
        XCTAssertEqual(SourcePieceKey.scene("abc").rawValue, "scene.abc")
        XCTAssertEqual(SourcePieceKey.attachment("abc").rawValue, "attachment.abc")
    }

    func test_movedFile_carriesItsKey_plainFileCarriesNone() throws {
        let temporary = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try Data("x".utf8).write(to: temporary)
        let keyed = try XCTUnwrap(SourceFiles.move(temporary, name: "photo.jpg", key: "scene.abc"))
        XCTAssertEqual(SourceFiles.sourceKey(of: keyed), "scene.abc")
        XCTAssertEqual(keyed.lastPathComponent, "photo.jpg")
        let other = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try Data("y".utf8).write(to: other)
        let plain = try XCTUnwrap(SourceFiles.move(other, name: "doc.pdf"))
        XCTAssertNil(SourceFiles.sourceKey(of: plain))
        SourceFiles.discard(keyed)
        SourceFiles.discard(plain)
    }

    func test_importedCopy_keepsTheKey_andTheZoneNumbersIt() throws {
        let temporary = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try Data("x".utf8).write(to: temporary)
        let keyed = try XCTUnwrap(SourceFiles.move(temporary, name: "photo.jpg", key: "scene.abc"))
        let copy = try XCTUnwrap(ComposerFileImporter.importFiles([keyed]).copies.first)
        XCTAssertEqual(copy.sourceKey, "scene.abc")

        var state = ConversationComposerState()
        let attachmentId = state.appendFilePiece(copy)
        XCTAssertEqual(state.attachedSourcePieceKeys, ["scene.abc"])
        XCTAssertEqual(state.sourcePieceAttachmentIds(for: "scene.abc"), [attachmentId])
        try? FileManager.default.removeItem(at: copy.tempURL)
    }

    func test_removedPiece_freesItsKey() throws {
        var state = ConversationComposerState()
        let id = state.appendFilePiece(ImportedFileCopy(tempURL: URL(fileURLWithPath: "/tmp/x.jpg"), fileName: "x.jpg",
                                                        mimeType: "image/jpeg", fileSize: 1, sourceKey: "scene.a"))
        state.pendingAttachments.removeAll { $0.id == id }
        XCTAssertEqual(state.attachedSourcePieceKeys, [])
    }

    // MARK: - La réponse tardive et le cache d'abord

    @MainActor
    func test_retryOfALeftChip_neverPaintsTheChipShownNow() async throws {
        let story = try media("s", post: "ps")
        let reel = try media("r", post: "pr", type: "REEL")
        let gate = SceneFetchGate()
        let model = SceneSourceModel(fetch: { kind, _ in try await gate.serve(kind) }, cache: SceneMediaCache(), owner: { "me" })

        await gate.fail(.story)
        await model.show([.story])
        guard case .failed = model.phase else { return XCTFail("la puce Stories devait être en échec") }

        let retry = Task { await model.reload() }
        await gate.waitUntilAsked(.story, count: 2)
        await gate.release(.reel, with: [reel])
        await model.show([.reel])
        await gate.release(.story, with: [story])
        await gate.drain()
        await retry.value

        XCTAssertEqual(model.phase.items.map(\.id), ["r"])
    }

    /// Rouvert APRÈS la fenêtre de fraîcheur (#23181) : le cache d'abord, puis la relecture.
    @MainActor
    func test_reopeningAChip_servesTheCacheBeforeTheNetwork() async throws {
        let story = try media("s", post: "ps")
        let cache = SceneMediaCache()
        let gate = SceneFetchGate()
        let opened = Date(timeIntervalSince1970: 50_000)
        let fetch: SceneSourceModel.PageFetch = { kind, _, _ in (try await gate.serve(kind), nil) }
        let first = SceneSourceModel(page: fetch, cache: cache, owner: { "me" }, now: { opened })
        await gate.release(.story, with: [story])
        await first.show([.story])

        let reopened = SceneSourceModel(page: fetch, cache: cache, owner: { "me" },
                                        now: { opened.addingTimeInterval(SourcesFreshness.window + 1) })
        let refresh = Task { await reopened.show([.story]) }
        await gate.waitUntilAsked(.story, count: 2)
        XCTAssertEqual(reopened.phase.items.map(\.id), ["s"], "le cache se sert avant la relecture, sans squelette")
        XCTAssertEqual(reopened.months.first?.sections.map(\.id), ["ps"])
        await gate.release(.story, with: [story])
        await gate.drain()
        await refresh.value
    }

    @MainActor
    func test_search_asksTheGatewayWithQ_andNeverOverwritesTheUnfilteredCache() async throws {
        let all = [try media("a", post: "p1"), try media("b", post: "p2")]
        let cache = SceneMediaCache()
        let asked = SceneQueries()
        let model = SceneSourceModel(fetch: { _, query in
            await asked.note(query)
            return query == nil ? all : [all[1]]
        }, cache: cache, owner: { "me" })

        await model.show([.post])
        await model.show([.post], query: "  dakar ")

        let queries = await asked.all
        XCTAssertEqual(queries, [nil, "dakar"])
        XCTAssertEqual(model.phase.items.map(\.id), ["b"])
        XCTAssertEqual(model.servedQuery, "dakar", "La page servie répond à « dakar » : la vue ne la refiltre pas")
        XCTAssertEqual(cache.items(kinds: [.post], owner: "me")?.map(\.id), ["a", "b"])
    }

    @MainActor
    func test_search_failedReread_keepsAnsweringThePreviousQuery() async throws {
        let all = [try media("a", post: "p1")]
        let model = SceneSourceModel(fetch: { _, query in
            if query != nil { throw URLError(.badServerResponse) }
            return all
        }, cache: SceneMediaCache(), owner: { "me" })

        await model.show([.post])
        await model.show([.post], query: "dakar")

        XCTAssertEqual(model.servedQuery, "", "Une relecture en échec ne fait pas passer la page d'avant pour la réponse")
    }

    @MainActor
    func test_cache_isPerAccount() async throws {
        let cache = SceneMediaCache()
        cache.store([try media("s", post: "ps")], kinds: [.story], owner: "alice")
        XCTAssertNil(cache.items(kinds: [.story], owner: "bob"))
        XCTAssertNil(cache.items(kinds: [.story], owner: nil))
        XCTAssertEqual(cache.items(kinds: [.story], owner: "alice")?.map(\.id), ["s"])
    }

    // MARK: - La famille servie par la passerelle, la méta d'une ligne

    func test_queryItems_familyChip_sendsTheFamily_andListsWithoutTyping() {
        let items = ConversationSourceQuery.items(query: "", family: .documents)
        XCTAssertEqual(items.first { $0.name == "family" }?.value, "document")
        XCTAssertNil(items.first { $0.name == "q" })
        XCTAssertTrue(ConversationSourceQuery.searches(query: "", family: .documents))
        XCTAssertFalse(ConversationSourceQuery.searches(query: " ", family: .conversations))
    }

    func test_queryItems_conversationsChip_sendsOnlyTheName() {
        let items = ConversationSourceQuery.items(query: "billet", family: .conversations)
        XCTAssertEqual(items.first { $0.name == "q" }?.value, "billet")
        XCTAssertNil(items.first { $0.name == "family" })
        XCTAssertEqual(MeeshySpaceFilter.media.searchFamily, "media")
        XCTAssertEqual(MeeshySpaceFilter.audios.searchFamily, "audio")
        XCTAssertNil(MeeshySpaceFilter.scenes.searchFamily)
    }

    func test_meta_receivedFile_namesSenderConversationAndDate() {
        let date = Date(timeIntervalSince1970: 1_796_000_000)
        let line = ConversationSourceMeta.line(senderName: "Léa", conversationTitle: "Week-end", mine: false, date: date)
        XCTAssertTrue(line.contains("Léa"), line)
        XCTAssertTrue(line.contains("Week-end"), line)
        XCTAssertNotEqual(line, ConversationSourceMeta.line(senderName: "Léa", conversationTitle: "Week-end", mine: true, date: date))
    }

    func test_meta_directConversation_withoutDate_staysReadable() {
        let line = ConversationSourceMeta.line(senderName: nil, conversationTitle: nil, mine: false, date: nil)
        XCTAssertFalse(line.contains("·"), line)
    }

    // MARK: - Le champ en ligne et le clavier

    func test_besideKeyboard_largeDetent_shrinksSoBarAndZoneStayOnScreen() {
        let detents = ComposerPanelDetents(compact: 336, windowHeight: 874, safeAreaTop: 62, safeAreaBottom: 34)
        XCTAssertEqual(detents.height(.large, besideKeyboard: 336, safeAreaBottom: 34), 296)
        XCTAssertEqual(detents.height(.compact, besideKeyboard: 336, safeAreaBottom: 34), 296)
    }

    func test_besideKeyboard_neverBelowOneRowOfTiles() {
        let detents = ComposerPanelDetents(compact: 336, windowHeight: 874, safeAreaTop: 62, safeAreaBottom: 34)
        XCTAssertEqual(detents.height(.large, besideKeyboard: 800, safeAreaBottom: 34), ComposerPanelHandleLaw.minimumHeight)
    }
}

/// Une passerelle tenue à la main : chaque genre répond quand le témoin le relâche.
actor SceneFetchGate {
    private var waiting: [KernelService.SceneKind: [CheckedContinuation<[KernelService.SceneMedia], Error>]] = [:]
    private var ready: [KernelService.SceneKind: Result<[KernelService.SceneMedia], Error>] = [:]
    private var asked: [KernelService.SceneKind: Int] = [:]

    func serve(_ kind: KernelService.SceneKind) async throws -> [KernelService.SceneMedia] {
        asked[kind, default: 0] += 1
        if let result = ready.removeValue(forKey: kind) { return try result.get() }
        return try await withCheckedThrowingContinuation { waiting[kind, default: []].append($0) }
    }

    func fail(_ kind: KernelService.SceneKind) {
        settle(kind, .failure(URLError(.badServerResponse)))
    }

    func release(_ kind: KernelService.SceneKind, with items: [KernelService.SceneMedia]) {
        settle(kind, .success(items))
    }

    /// Rend la main au plus tard après deux secondes : un modèle qui ne demande rien fait tomber le témoin, il ne le fige pas.
    func waitUntilAsked(_ kind: KernelService.SceneKind, count: Int) async {
        let deadline = ContinuousClock.now + .seconds(2)
        while asked[kind, default: 0] < count, ContinuousClock.now < deadline {
            try? await Task.sleep(for: .milliseconds(5))
        }
    }

    /// Relâche tout ce qui attend encore : aucun témoin ne laisse de continuation pendante.
    func drain() {
        for (_, queue) in waiting { queue.forEach { $0.resume(returning: []) } }
        waiting = [:]
    }

    private func settle(_ kind: KernelService.SceneKind, _ result: Result<[KernelService.SceneMedia], Error>) {
        guard var queue = waiting[kind], !queue.isEmpty else { ready[kind] = result; return }
        queue.removeFirst().resume(with: result)
        waiting[kind] = queue
    }
}

private actor SceneQueries {
    private(set) var all: [String?] = []
    func note(_ query: String?) { all.append(query) }
}
