import XCTest
@testable import MeeshySDK
@testable import Meeshy

/// Rend, pour chaque URL demandée, le fichier qu'on lui a confié.
private final class FilesByURLResolver: MediaSaveSourceResolving, @unchecked Sendable {
    var files: [String: URL] = [:]
    private(set) var requests: [MediaSaveRequest] = []

    func resolveLocalFile(for request: MediaSaveRequest) async throws -> URL {
        requests.append(request)
        guard let file = files[request.remoteURLString] else { throw MediaSaveError.sourceUnavailable }
        return file
    }
}

/// Le même, mais qui prend son temps : le second geste arrive pendant la lecture.
private final class SlowFilesResolver: MediaSaveSourceResolving, @unchecked Sendable {
    var files: [String: URL] = [:]
    private(set) var requests: [MediaSaveRequest] = []

    func resolveLocalFile(for request: MediaSaveRequest) async throws -> URL {
        requests.append(request)
        try await Task.sleep(nanoseconds: 50_000_000)
        guard let file = files[request.remoteURLString] else { throw MediaSaveError.sourceUnavailable }
        return file
    }
}

/// #26059 — d'une publication, d'une story ou d'un réel, le Kernel garde le lien : jamais une copie, avec ou sans média, les
/// miennes comme celles des autres. Les fichiers, eux, se gardent encore depuis la Galerie : leur lot se teste ici.
@MainActor
final class KernelKeepPublicationTests: XCTestCase {

    // MARK: - Fabriques

    private func post(media: [(name: String, mime: String)], type: String = "POST",
                      authorId: String = "68f33afa8ae497b2054c84d7", username: String = "auteur",
                      extraJSON: String = "") -> FeedPost {
        let items = media.enumerated().map { index, item in
            #"{"id":"6aa868a7d5f0ce06898b83\#(String(format: "%02d", 10 + index))","fileName":"\#(item.name)","mimeType":"\#(item.mime)","fileUrl":"https://cdn.meeshy.test/\#(item.name)","order":\#(index)}"#
        }.joined(separator: ",")
        let api: APIPost = JSONStub.decode("""
        {"id":"6aa868a7d5f0ce06898b8301","type":"\(type)","content":"Trois souvenirs","createdAt":"2026-12-08T10:00:00.000Z",
         "author":{"id":"\(authorId)","username":"\(username)"},
         "media":[\(items)]\(extraJSON)}
        """)
        return api.toFeedPost(preferredLanguages: [])
    }

    private var threeMediaPost: FeedPost {
        post(media: [("plage.jpg", "image/jpeg"), ("vague.mp4", "video/mp4"), ("dune.jpg", "image/jpeg")])
    }

    private func story(id: String = "s1") -> StoryItem {
        StoryItem(id: id, content: "Coucher", media: [], storyEffects: nil, createdAt: Date(), expiresAt: nil, isViewed: false)
    }

    private func file(_ bytes: [UInt8], _ ext: String) throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("keep-pub-\(UUID().uuidString).\(ext)")
        try Data(bytes).write(to: url)
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }

    // MARK: - Ce qui s'offre

    private func action(for post: FeedPost, gate: ContentExitGate = .open, isRegistered: Bool = true, kernelAvailable: Bool = true,
                        keepsLinks: Bool = true) -> (() -> Void)? {
        PostSaveAction.keepInKernelAction(for: post, coordinator: MediaSaveCoordinator(exitGate: gate, resolver: FilesByURLResolver()),
                                          isRegistered: isRegistered, kernelAvailable: kernelAvailable, keepsLinks: keepsLinks)
    }

    func test_action_isOffered_onEveryPublication_withOrWithoutMedia_whateverItsKindOrScene() {
        var scened = threeMediaPost
        scened.storyEffects = StoryEffects()
        for (what, publication) in [("texte", post(media: [])), ("trois médias", threeMediaPost), ("scène d'un autre", scened),
                                    ("réel", post(media: [("vague.mp4", "video/mp4")], type: "REEL"))] {
            XCTAssertNotNil(action(for: publication), what)
        }
    }

    func test_action_isAbsent_withoutAnAccount_aKernel_aGatewayThatKeepsLinks_orAnOpenGate() {
        XCTAssertNil(action(for: threeMediaPost, isRegistered: false))
        XCTAssertNil(action(for: threeMediaPost, kernelAvailable: false))
        XCTAssertNil(action(for: threeMediaPost, keepsLinks: false), "un serveur plus ancien refuserait : l'entrée n'existe pas")
        XCTAssertNil(action(for: threeMediaPost, gate: .sealed))
    }

    /// La règle est la même pour une story : sa carte de « Mes stories » l'offre comme son lecteur.
    func test_action_onAStory_followsTheSameRule_andIsAbsentUntilItIsSent() {
        func offered(_ story: StoryItem, isRegistered: Bool = true, kernelAvailable: Bool = true, keepsLinks: Bool = true) -> Bool {
            PostSaveAction.keepInKernelAction(for: KernelPublicationMark(story, in: nil),
                                              coordinator: MediaSaveCoordinator(exitGate: .open, resolver: FilesByURLResolver()),
                                              isRegistered: isRegistered, kernelAvailable: kernelAvailable, keepsLinks: keepsLinks) != nil
        }
        XCTAssertTrue(offered(story()))
        XCTAssertFalse(offered(story(id: "")), "pas encore envoyée, elle n'a pas d'adresse")
        XCTAssertFalse(offered(story(), isRegistered: false))
        XCTAssertFalse(offered(story(), kernelAvailable: false))
        XCTAssertFalse(offered(story(), keepsLinks: false))
    }

    // MARK: - Ce qui se garde

    func test_mark_ofAPublication_isItsLink_whateverTheMedia() throws {
        let mark = try XCTUnwrap(KernelPublicationMark(threeMediaPost))
        XCTAssertEqual(mark.postId, "6aa868a7d5f0ce06898b8301")
        XCTAssertEqual(mark.type, "POST")
        XCTAssertEqual(mark.excerpt, "Trois souvenirs")
        XCTAssertEqual(mark.date, threeMediaPost.timestamp)
        let story = story()
        XCTAssertEqual(KernelPublicationMark(story, in: StoryGroup(id: "u1", username: "auteur", avatarColor: "000000", stories: [])),
                       KernelPublicationMark(postId: "s1", type: "STORY", author: "auteur", excerpt: "Coucher", date: story.createdAt))
    }

    /// Le brouillon porte le lien et la date, aucun fichier ; l'auteur et l'extrait ne servent qu'à la feuille.
    func test_prepare_sealsTheLinkAlone() throws {
        let mark = KernelPublicationMark(postId: "6aa868a7d5f0ce06898b8301", type: "REEL", author: "auteur", excerpt: "Trois souvenirs")
        guard case .ready(let parcel) = KernelKeptPreparer.prepare(mark, account: "u1", now: Date(timeIntervalSince1970: 1_800_000_000)) else {
            return XCTFail("un signet se prépare sans rien lire")
        }
        XCTAssertEqual(parcel.subject, .publication)
        XCTAssertTrue(parcel.categories.isEmpty, "aucun dossier à code propre n'est en jeu")
        XCTAssertNil(parcel.reading)
        guard case .refused = KernelKeptPreparer.prepare(mark, account: nil) else { return XCTFail("sans compte, rien") }
    }

    /// Ce qui part vraiment, relu sous la clé du dossier : ni l'auteur ni l'extrait que la feuille montre.
    func test_keep_theSealedManifest_carriesNeitherTheAuthorNorTheExcerpt() async throws {
        let gateway = FakeKeptGateway(), folderKey = KernelCrypto.randomKey()
        let folder = KernelKeptFolder(account: "u1", key: folderKey, session: "s", service: gateway, isInside: { true })
        let mark = KernelPublicationMark(postId: "6aa868a7d5f0ce06898b8301", type: "REEL", author: "Awa Témoin", excerpt: "Trois souvenirs",
                                         date: Date(timeIntervalSince1970: 1_000))
        guard case .ready(let parcel) = KernelKeptPreparer.prepare(mark, account: "u1") else { return XCTFail("prêt") }
        guard case .kept = try await folder.keep(parcel.draft, recheck: { nil }) else { return XCTFail("gardé") }

        let deposits = await gateway.deposits, sealed = try XCTUnwrap(deposits.first)
        let itemKey = try KernelCrypto.unwrapItemKey(sealed.wrappedDek, categoryKey: folderKey, clientItemId: sealed.clientItemId)
        let json = try KernelCrypto.openManifestJSON(sealed.encryptedManifest, dek: itemKey)
        let manifest = try XCTUnwrap(JSONSerialization.jsonObject(with: json) as? [String: Any])
        let kept = try XCTUnwrap(manifest["kept"] as? [String: Any]), body = try XCTUnwrap(kept["body"] as? [String: Any])
        XCTAssertEqual(Set(body.keys), ["ref", "keptAt"])
        XCTAssertEqual(body["ref"] as? [String: String], ["postId": "6aa868a7d5f0ce06898b8301", "type": "REEL"])
        let text = String(decoding: json, as: UTF8.self)
        for shown in ["Awa", "Témoin", "T\\u00e9moin", "souvenirs"] { XCTAssertFalse(text.contains(shown), shown) }
    }

    // MARK: - Un lien, une fois

    private func parcel(_ postId: String, type: String = "POST") throws -> KernelKeptParcel {
        let mark = KernelPublicationMark(postId: postId, type: type, author: "auteur", excerpt: nil)
        guard case .ready(let parcel) = KernelKeptPreparer.prepare(mark, account: KernelKeptVaultTests.account) else { throw KernelCrypto.Failure.malformed }
        return parcel
    }

    /// Kernel ouvert avec le code : le même lien ne se garde pas deux fois, quel que soit le genre servi, où qu'il soit dans la liste.
    func test_keep_aLinkAlreadyInTheKernel_isRecognised_whereverItStands() async throws {
        let gateway = FakeKeptGateway(pageSize: 1), exported = Data((0..<64).map { UInt8($0) }), master = KernelCrypto.randomKey()
        let vault = KernelKeptVaultTests()
        func keep(_ parcel: KernelKeptParcel) async throws -> KernelKeptOutcome? {
            try await vault.openedModel(gateway: gateway, exportKey: exported, masterKey: master).0.keep(parcel)
        }
        for id in ["p1", "p2", "p3"] {
            guard case .kept = try await keep(try parcel(id)) else { return XCTFail("\(id) n'y était pas") }
        }

        let again = try await keep(try parcel("p1", type: "REEL"))

        XCTAssertEqual(again, .alreadyKept(id: "k0"))
        let rows = await gateway.rows
        XCTAssertEqual(rows.count, 3)
    }

    func test_backgroundKeep_aLinkAlreadyThere_saysSo_andOpensTheKernel() throws {
        let announcer = KernelPhone.Announcer()
        let keeper = KernelBackgroundKeep(announcer: announcer, center: NotificationCenter(), owner: { "a" }, sessionEnding: nil)

        keeper.announce(try parcel("p1"), outcome: .alreadyKept(id: "k0"), reason: "")

        XCTAssertEqual(announcer.kept.map(\.message), [KernelKeptCopy.alreadyKept])
        XCTAssertEqual(announcer.kept.first?.actionLabel, KernelKeepCopy.open)
    }

    func test_keepMark_opensTheSheet_withoutReadingAnyFile() async throws {
        let resolver = FilesByURLResolver()
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: resolver, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        await coordinator.keepInKernel(try XCTUnwrap(KernelPublicationMark(threeMediaPost)))
        let batch = try XCTUnwrap(coordinator.kernelBatch)
        XCTAssertTrue(batch.items.isEmpty)
        XCTAssertEqual(batch.message?.messageId, "6aa868a7d5f0ce06898b8301")
        XCTAssertEqual(batch.owner, KernelKeptVaultTests.account, "le lien n'est qu'au compte du geste")
        XCTAssertTrue(resolver.requests.isEmpty)

        let sealed = MediaSaveCoordinator(exitGate: .sealed, resolver: resolver, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        await sealed.keepInKernel(KernelPublicationMark(postId: "p1", type: "POST", author: "a", excerpt: nil))
        XCTAssertNil(sealed.kernelBatch)
    }

    /// Le compte change pendant que le lien se prépare, ou pendant que la porte répond : rien n'est gardé, ni chez l'un ni chez l'autre.
    func test_keepMark_theAccountChangesOnTheWay_keepsNothing() async throws {
        let mark = try XCTUnwrap(KernelPublicationMark(threeMediaPost))
        for (when, sameAccountReads, doorsAsked) in [("pendant la préparation", 1, 0), ("pendant la porte", 2, 1)] {
            let session = Session(first: "compte-a", then: "compte-b", after: sameAccountReads)
            let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: FilesByURLResolver(),
                                                   keepsWithoutCode: { _ in session.ask() }, account: { session.read() })

            await coordinator.keepInKernel(mark, keeper: KernelPhone(KernelGatewayDouble()).keeper)

            XCTAssertNil(coordinator.kernelBatch, when)
            XCTAssertEqual(session.asked, doorsAsked, when)
            XCTAssertFalse(coordinator.isProcessing, when)
        }
    }

    /// La garde refuse le lien d'un autre compte : pris pour être oublié, sans pavé ni dépôt.
    func test_keepMark_ofAnotherAccount_isRefusedByTheKeeper() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        try await phone.openOnce()
        let before = phone.gateway.depositCalls.count
        guard case .ready(let parcel) = KernelKeptPreparer.prepare(try XCTUnwrap(KernelPublicationMark(threeMediaPost)), account: "compte-b") else {
            return XCTFail("un signet se prépare sans rien lire")
        }

        let isTaken = await phone.keeper.takes(KernelKeepBatch(items: [], message: parcel, owner: "compte-b"))
        await phone.depositsAreOver()

        XCTAssertTrue(isTaken)
        XCTAssertTrue(phone.asked.isEmpty)
        XCTAssertEqual(phone.gateway.depositCalls.count, before)
        XCTAssertEqual(phone.gateway.items.count, 0)
    }

    /// Le compte lu `after` fois, puis le suivant.
    @MainActor
    private final class Session {
        nonisolated deinit {}
        private let first: String, then: String
        private var left: Int
        private(set) var asked = 0
        init(first: String, then: String, after: Int) { (self.first, self.then, self.left) = (first, then, after) }
        func read() -> String? {
            left -= 1
            return left >= 0 ? first : then
        }
        /// La porte, qui n'ajoute rien sans code.
        func ask() -> Bool {
            asked += 1
            return false
        }
    }

    func test_line_ofAPublication_saysItIsALink() throws {
        let mark = KernelPublicationMark(postId: "p1", type: "POST", author: "Awa", excerpt: "Trois souvenirs")
        guard case .ready(let parcel) = KernelKeptPreparer.prepare(mark, account: "u1") else { return XCTFail("prêt") }
        let line = KernelKeepLine(parcel)
        XCTAssertEqual(line.title, "Awa")
        XCTAssertEqual(line.subtitle, "Trois souvenirs")
        XCTAssertEqual(line.folder, KernelBookmarkCopy.folder)
        XCTAssertTrue(line.spoken.contains(KernelBookmarkCopy.linkOnly))
    }

    // MARK: - Le plein écran d'une publication

    /// Chaque page de la publication garde le même lien ; un média joint à un commentaire n'offre rien.
    func test_fullscreen_offersTheLink_neverForACommentMedia() {
        let page = MessageAttachment(id: "a1", messageId: "p1", fileName: "plage.jpg", mimeType: "image/jpeg", fileUrl: "https://x/plage.jpg")
        var keep = KernelKeepContext.publication(isRegistered: true)
        XCTAssertFalse(keep.offers(nil, page, kernelAvailable: true, keepsLinks: true), "aucune publication nommée")
        keep.mark = KernelPublicationMark(postId: "p1", type: "POST", author: "a", excerpt: nil)
        XCTAssertTrue(keep.offers(nil, page, kernelAvailable: true, keepsLinks: true))
        XCTAssertFalse(keep.offers(nil, page, kernelAvailable: true, keepsLinks: false))
        XCTAssertFalse(keep.offers(nil, page, kernelAvailable: false, keepsLinks: true))
        keep.withheld = ["a1"]
        XCTAssertFalse(keep.offers(nil, page, kernelAvailable: true, keepsLinks: true))
    }

    func test_postGallery_withholdsNoPageOfThePublicationItself() {
        XCTAssertTrue(PostGalleryLot.compose(post: threeMediaPost, comments: [], preferredLanguages: []).commentPieces.isEmpty)
    }

    // MARK: - Le lot de fichiers de la Galerie

    /// Un double toucher ne prépare qu'un lot : le second geste, pendant la
    /// préparation ou feuille ouverte, ne relit rien et ne remplace rien.
    func test_keepInKernel_secondTapWhilePreparing_readsNothingMore() async throws {
        let resolver = SlowFilesResolver()
        resolver.files = ["https://cdn.meeshy.test/plage.jpg": try file([0xFF, 0xD8, 0xFF], "jpg")]
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: resolver, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        let request = PostSaveMedia(kind: .image, url: "https://cdn.meeshy.test/plage.jpg", fileName: "plage.jpg").request
        let first = Task { await coordinator.keepInKernel([request], source: .publication) }
        let second = Task { await coordinator.keepInKernel([request], source: .publication) }
        _ = await (first.value, second.value)
        XCTAssertEqual(resolver.requests.count, 1)
        let third = Task { await coordinator.keepInKernel([request], source: .publication) }
        _ = await third.value
        XCTAssertEqual(resolver.requests.count, 1, "feuille ouverte : un nouveau geste ne la remplace pas")
        XCTAssertNotNil(coordinator.kernelBatch)
    }

    /// Seul chaque média est borné, jamais leur total : une publication dont
    /// les vidéos dépassent ENSEMBLE ce qu'un seul média peut peser se garde
    /// entière — chacune est projetée depuis son fichier et scellée à son tour.
    func test_keepInKernel_mediaWhoseTotalExceedsWhatOneMediaMayWeigh_stillReachTheSheet() async throws {
        let half = KernelCrypto.maxPlainSize / 2 + 1
        let first = try sparseFile(size: half, "mp4")
        let second = try sparseFile(size: half, "mp4")
        let resolver = FilesByURLResolver()
        resolver.files = ["https://cdn.meeshy.test/a.mp4": first, "https://cdn.meeshy.test/b.mp4": second]
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: resolver, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        let requests = ["a.mp4", "b.mp4"].map { (name: String) in
            PostSaveMedia(kind: .video, url: "https://cdn.meeshy.test/" + name, fileName: name).request
        }
        await coordinator.keepInKernel(requests, source: .publication)
        let prepared = try XCTUnwrap(coordinator.kernelBatch)
        XCTAssertEqual(prepared.items.map(\.name), ["a.mp4", "b.mp4"])
        XCTAssertGreaterThan(prepared.items.reduce(0) { $0 + $1.data.count }, KernelCrypto.maxPlainSize)
    }

    private func sparseFile(size: Int, _ ext: String) throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("keep-sparse-\(UUID().uuidString).\(ext)")
        XCTAssertTrue(FileManager.default.createFile(atPath: url.path, contents: nil))
        let handle = try FileHandle(forWritingTo: url)
        try handle.truncate(atOffset: UInt64(size))
        try handle.close()
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }

    // MARK: - La story

    func test_storyMenu_offersKeepRightAfterSave_onlyWhenTheKernelCanTakeIt() throws {
        let offered = StoryOptionsMenuPlan.resolve(hasStory: true, isOwnStory: false, hasAudioTranscript: false,
                                                   canCompose: false, offersKernel: true)
        let save = try XCTUnwrap(offered.entries.firstIndex(of: .save))
        XCTAssertEqual(offered.entries[save + 1], .keepInKernel)
        let absent = StoryOptionsMenuPlan.resolve(hasStory: true, isOwnStory: false, hasAudioTranscript: false, canCompose: false)
        XCTAssertFalse(absent.entries.contains(.keepInKernel), "jamais grisé : absent")
        let pending = StoryOptionsMenuPlan.resolve(hasStory: true, isOwnStory: true, hasAudioTranscript: false,
                                                   canCompose: false, isPending: true, offersKernel: true)
        XCTAssertFalse(pending.entries.contains(.keepInKernel), "une story en attente n'a rien sur le serveur à garder")
    }

    // MARK: - La boucle de la feuille : reprise sans doublon

    private func incoming(_ name: String) -> KernelIncoming {
        KernelIncoming(data: Data([0xFF, 0xD8, 0xFF]), name: name, mimeType: "image/jpeg", category: .image,
                       thumbnail: nil, source: "publication")
    }

    func test_keepRun_failsOnTheSecond_thenRetryStartsAtTheSecond_andNothingIsAddedTwice() async {
        let items = ["a.jpg", "b.jpg", "c.jpg"].map(incoming)
        var added: [String] = []
        var failNext = true
        let firstPass = await KernelKeepRun.resume(items, from: 0) { item in
            if item.name == "b.jpg", failNext { failNext = false; return false }
            added.append(item.name)
            return true
        }
        XCTAssertEqual(firstPass, 1, "un seul gardé avant l'échec")
        let retry = await KernelKeepRun.resume(items, from: firstPass) { item in
            added.append(item.name)
            return true
        }
        XCTAssertEqual(retry, 3)
        XCTAssertEqual(added, ["a.jpg", "b.jpg", "c.jpg"], "le nouvel essai reprend au 2e, aucun ajout ne se répète")
    }

    func test_keepFailure_saysWhatIsAlreadyKept() {
        let alone = KernelKeepCopy.failure("Réseau coupé", kept: 0, of: 3)
        XCTAssertEqual(alone, "Réseau coupé")
        let partial = KernelKeepCopy.failure("Réseau coupé", kept: 2, of: 3)
        XCTAssertTrue(partial.contains("Réseau coupé") && partial.contains("2") && partial.contains("3"), partial)
    }
}
