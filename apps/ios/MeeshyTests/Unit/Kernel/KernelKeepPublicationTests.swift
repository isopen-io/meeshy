import XCTest
import MeeshySDK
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

/// #22451 (G4) — une publication, une story ou un seul de leurs médias se
/// garde dans le Kernel : « toute la publication ou ce média ».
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

    private func story(media: [FeedMedia], repostOfId: String? = nil) -> StoryItem {
        StoryItem(id: "s1", content: "Coucher", media: media, storyEffects: nil, createdAt: Date(), expiresAt: nil,
                  repostOfId: repostOfId, isViewed: false)
    }

    private func group(of ownerId: String, _ stories: [StoryItem] = []) -> StoryGroup {
        StoryGroup(id: ownerId, username: "auteur", avatarColor: "000000", stories: stories)
    }

    private func file(_ bytes: [UInt8], _ ext: String) throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("keep-pub-\(UUID().uuidString).\(ext)")
        try Data(bytes).write(to: url)
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }

    private func batch(of coordinator: MediaSaveCoordinator) async -> KernelKeepBatch? {
        for _ in 0..<200 {
            if let batch = coordinator.kernelBatch { return batch }
            try? await Task.sleep(nanoseconds: 10_000_000)
        }
        return nil
    }

    // MARK: - La règle : toute la publication, ou le média affiché

    private let authorId = "68f33afa8ae497b2054c84d7"
    private let viewerId = "68f33afa8ae497b2054c84e9"

    /// Une scène dont la photo posée est RECADRÉE et la vidéo COUPÉE : des
    /// bornes, jamais un ré-encodage — le fichier servi est la source entière.
    private func boundedScene() -> StoryEffects {
        var cropped = StoryMediaObject(postMediaId: "6aa868a7d5f0ce06898b8310", mediaType: "image", aspectRatio: 1)
        cropped.crop = MediaCropRect(x: 0.2, y: 0.2, width: 0.5, height: 0.5)
        var trimmed = StoryMediaObject(postMediaId: "6aa868a7d5f0ce06898b8311", mediaType: "video", aspectRatio: 1)
        trimmed.sourceStart = 20
        var effects = StoryEffects()
        effects.mediaObjects = [cropped, trimmed]
        effects.canvasV3 = CanvasV3(scenes: [SceneV3(id: "s1", objects: [])])
        return effects
    }

    func test_resolve_threeMediaPost_offersTheWholePublication_andOnlyTheMediaTheHostShows() throws {
        let unknown = try XCTUnwrap(PublicationKernelKeep.resolve(for: threeMediaPost, mayLeave: true, viewerId: viewerId))
        XCTAssertEqual(unknown.whole.map(\.fileName), ["plage.jpg", "vague.mp4", "dune.jpg"])
        XCTAssertNil(unknown.shown, "l'hôte ne dit pas quel média il montre : « Ce média » n'existe pas")
        XCTAssertFalse(unknown.asksFirst)

        let onPage3 = try XCTUnwrap(PublicationKernelKeep.resolve(for: threeMediaPost, mayLeave: true, viewerId: viewerId,
                                                                  shownMediaId: "6aa868a7d5f0ce06898b8312"))
        XCTAssertEqual(onPage3.shown?.fileName, "dune.jpg", "le média AFFICHÉ, jamais la première vidéo")
        XCTAssertEqual(onPage3.shownPosition, 3)
        XCTAssertTrue(onPage3.asksFirst, "une publication à plusieurs médias demande d'abord : tout, ou ce média")
    }

    /// La fuite fermée : la scène d'un AUTRE ne livre jamais ses fichiers
    /// bruts, dont l'auteur a recadré ou coupé ce qu'il ne voulait pas montrer.
    func test_resolve_someoneElsesScene_withCropOrTrim_offersNoneOfItsMedia() {
        var scened = threeMediaPost
        scened.storyEffects = boundedScene()
        XCTAssertNil(PublicationKernelKeep.resolve(for: scened, mayLeave: true, viewerId: viewerId))
        XCTAssertNil(PublicationKernelKeep.resolve(for: scened, mayLeave: true, viewerId: nil))
    }

    func test_resolve_myOwnScene_keepsMyOwnMedia() throws {
        var scened = threeMediaPost
        scened.storyEffects = boundedScene()
        let keep = try XCTUnwrap(PublicationKernelKeep.resolve(for: scened, mayLeave: true, viewerId: authorId))
        XCTAssertEqual(keep.whole.count, 3, "l'auteur a déjà ses originaux : rien ne fuit")
    }

    func test_resolve_bareRepostOfSomeoneElsesScene_offersNothing() {
        let original = threeMediaPost
        let repost = RepostContent(id: "r1", author: "auteur", authorId: authorId, authorUsername: "auteur", content: "",
                                   type: "POST", storyEffects: boundedScene(), media: original.media)
        var outer = post(media: [])
        outer.repost = repost
        XCTAssertEqual(outer.reelDisplayMedia.count, 3)
        XCTAssertNil(PublicationKernelKeep.resolve(for: outer, mayLeave: true, viewerId: viewerId))
    }

    /// Le repartage d'une source éphémère porte sa PROPRE copie des médias et
    /// de la scène : il reste l'enveloppe, l'œuvre est celle de la source.
    func test_resolve_repostCarryingItsOwnSnapshot_byTheReposter_offersNothing() {
        var outer = post(media: [("plage.jpg", "image/jpeg"), ("vague.mp4", "video/mp4")], authorId: viewerId, username: "repartageur")
        outer.storyEffects = boundedScene()
        outer.repost = RepostContent(id: "r1", author: "auteur", authorId: authorId, authorUsername: "auteur", content: "",
                                     type: "STORY", storyEffects: boundedScene(), media: outer.media)
        XCTAssertNil(PublicationKernelKeep.resolve(for: outer, mayLeave: true, viewerId: viewerId))
    }

    /// Un repartage NU d'une scène : l'enveloppe ne porte ni médias ni scène,
    /// les fichiers sont ceux de la source, et seul son auteur les garde, à son nom.
    func test_resolve_bareRepostOfMyOwnScene_isKeptByMe_inMyName() throws {
        let original = threeMediaPost
        var outer = post(media: [], authorId: viewerId, username: "repartageur")
        outer.repost = RepostContent(id: "r1", author: "auteur", authorId: authorId, authorUsername: "auteur", content: "",
                                     type: "POST", storyEffects: boundedScene(), media: original.media)
        let keep = try XCTUnwrap(PublicationKernelKeep.resolve(for: outer, mayLeave: true, viewerId: authorId))
        XCTAssertEqual(keep.whole.map(\.authorUsername), ["auteur", "auteur", "auteur"])
    }

    /// Forme RÉELLE de `POST /posts/:id/repost` sur une source ÉPHÉMÈRE : la
    /// passerelle duplique les octets (nouvelles URL) et recopie la scène dans
    /// l'enveloppe (`PostService.repostPost`, snapshot). Rien, côté client, ne
    /// distingue cette copie des médias propres de celui qui repartage : la
    /// prudence ferme l'entrée aux deux, l'auteur de la story compris — il a ses
    /// originaux ailleurs.
    func test_resolve_quoteOfAStory_carryingTheGatewaySnapshot_isClosedToBothAuthors() {
        var quote = post(media: [("copie-plage.jpg", "image/jpeg"), ("copie-vague.mp4", "video/mp4")],
                         type: "STORY", authorId: viewerId, username: "citeur")
        quote.storyEffects = boundedScene()
        quote.isQuote = true
        let story = post(media: [("plage.jpg", "image/jpeg"), ("vague.mp4", "video/mp4")], type: "STORY")
        quote.repost = RepostContent(id: "r1", author: "auteur", authorId: authorId, authorUsername: "auteur", content: "",
                                     type: "STORY", storyEffects: boundedScene(), media: story.media)
        XCTAssertNil(PublicationKernelKeep.resolve(for: quote, mayLeave: true, viewerId: authorId))
        XCTAssertNil(PublicationKernelKeep.resolve(for: quote, mayLeave: true, viewerId: viewerId))
    }

    /// Forme RÉELLE du composeur de republication : `POST /posts { repostOfId,
    /// mediaIds, storyEffects }` réclame les médias du DEMANDEUR et n'écrit
    /// jamais `isQuote`, qui reste à son défaut `false`. Les fichiers montrés
    /// sont ceux de B, recadrés par sa scène : A, auteur de la source, ne garde
    /// pas les fichiers bruts de B — ce que B a masqué y est.
    func test_resolve_republicationCarryingItsOwnSceneMedia_withoutQuoteFlag_isNotKeptByTheSourceAuthor() {
        var republication = post(media: [("mienne.jpg", "image/jpeg")], authorId: viewerId, username: "republieur")
        republication.storyEffects = boundedScene()
        republication.isQuote = false
        let source = post(media: [("plage.jpg", "image/jpeg")])
        republication.repost = RepostContent(id: "r1", author: "auteur", authorId: authorId, authorUsername: "auteur",
                                             content: "", type: "POST", storyEffects: boundedScene(), media: source.media)
        XCTAssertNil(PublicationKernelKeep.resolve(for: republication, mayLeave: true, viewerId: authorId),
                     "l'auteur de la source ne garde pas les fichiers bruts de la scène d'un autre")
        XCTAssertNil(PublicationKernelKeep.resolve(for: republication, mayLeave: true, viewerId: viewerId),
                     "deux auteurs en jeu, aucun n'est seul propriétaire : fermé")
    }

    func test_resolve_republicationOfMyOwnWork_withMyOwnSceneMedia_keepsThemInMyName() throws {
        var republication = post(media: [("mienne.jpg", "image/jpeg")], authorId: authorId, username: "auteur")
        republication.storyEffects = boundedScene()
        let source = post(media: [("plage.jpg", "image/jpeg")])
        republication.repost = RepostContent(id: "r1", author: "auteur", authorId: authorId, authorUsername: "auteur",
                                             content: "", type: "POST", storyEffects: boundedScene(), media: source.media)
        let keep = try XCTUnwrap(PublicationKernelKeep.resolve(for: republication, mayLeave: true, viewerId: authorId))
        XCTAssertEqual(keep.whole.map(\.fileName), ["mienne.jpg"])
        XCTAssertEqual(keep.whole.first?.authorUsername, "auteur")
    }

    /// Une republication SIMPLE (sans scène) qui porte les médias de B se range
    /// au nom de B, l'auteur des fichiers — jamais au nom de la source, A. Même
    /// critère que le filigrane de « Sauvegarder » (`savedWorkAuthorUsername`).
    func test_resolve_plainRepublicationCarryingItsOwnMedia_isNamedAfterItsOwnAuthor() throws {
        var republication = post(media: [("mienne.jpg", "image/jpeg")], authorId: viewerId, username: "republieur")
        let source = post(media: [("plage.jpg", "image/jpeg")])
        republication.repost = RepostContent(id: "r1", author: "auteur", authorId: authorId, authorUsername: "auteur",
                                             content: "", type: "POST", storyEffects: nil, media: source.media)
        let keep = try XCTUnwrap(PublicationKernelKeep.resolve(for: republication, mayLeave: true, viewerId: authorId))
        XCTAssertEqual(keep.whole.map(\.authorUsername), ["republieur"])
        XCTAssertEqual(keep.whole.first?.authorUsername, republication.savedWorkAuthorUsername)
    }

    /// Forme DÉTACHÉE de la copie d'une source éphémère : B a republié la
    /// story de A en POST, la passerelle a recopié les octets entiers et la
    /// scène sous B, puis `detachReposts` a effacé `repostOfId` au balayage des
    /// stories expirées. Seul `copiesEphemeralSource` dit encore que l'œuvre
    /// n'est pas celle de B.
    func test_resolve_detachedCopyOfAStory_servedAsAPost_isNotKeptByTheReposter() {
        var copy = post(media: [("copie-plage.jpg", "image/jpeg"), ("copie-vague.mp4", "video/mp4")],
                        authorId: viewerId, username: "republieur", extraJSON: #","copiesEphemeralSource":true"#)
        copy.storyEffects = boundedScene()
        XCTAssertNil(copy.repost)
        XCTAssertFalse(copy.isRepostSourceUnavailable)
        XCTAssertTrue(copy.copiesEphemeralSource)
        XCTAssertNil(copy.kernelWorkAuthorId, "l'auteur de l'œuvre n'est pas celui de l'enveloppe")
        XCTAssertNil(PublicationKernelKeep.resolve(for: copy, mayLeave: true, viewerId: viewerId))
    }

    /// Un tiers repartage NU la copie détachée de B : les fichiers montrés sont
    /// ceux de la copie, que B n'a pas composés.
    func test_resolve_bareRepostOfADetachedCopy_isNotKeptByTheCopier() {
        let source = post(media: [("copie-plage.jpg", "image/jpeg")])
        var outer = post(media: [], authorId: "68f33afa8ae497b2054c84f1", username: "tiers", extraJSON: """
        ,"repostOfId":"6aa868a7d5f0ce06898b8350","repostOf":{"id":"6aa868a7d5f0ce06898b8350","type":"POST","createdAt":"2026-12-08T09:00:00.000Z","author":{"id":"\(viewerId)","username":"republieur"},"copiesEphemeralSource":true,"media":[{"id":"6aa868a7d5f0ce06898b8360","fileName":"copie-plage.jpg","mimeType":"image/jpeg","fileUrl":"https://cdn.meeshy.test/copie-plage.jpg","order":0}]}
        """)
        XCTAssertEqual(outer.repost?.copiesEphemeralSource, true)
        outer.repost = outer.repost.map { repost in
            var scened = RepostContent(id: repost.id, author: repost.author, authorId: repost.authorId,
                                       authorUsername: repost.authorUsername, content: "", type: "POST",
                                       storyEffects: boundedScene(), media: source.media)
            scened.copiesEphemeralSource = repost.copiesEphemeralSource
            return scened
        }
        XCTAssertNil(outer.kernelWorkAuthorId)
        XCTAssertNil(PublicationKernelKeep.resolve(for: outer, mayLeave: true, viewerId: viewerId))
    }

    /// Une copie d'une source éphémère n'est jamais prouvée simple, même SANS scène : ce qu'elle recopie, seule sa source
    /// le disait. Ni le copieur ni un autre ne garde ses fichiers bruts, pas plus que par un repartage de la copie.
    func test_resolve_plainDetachedCopy_offersNothing() {
        let copy = post(media: [("copie-plage.jpg", "image/jpeg")], authorId: viewerId, username: "republieur",
                        extraJSON: #","copiesEphemeralSource":true"#)
        let outer = post(media: [], authorId: "68f33afa8ae497b2054c84f1", username: "tiers", extraJSON: """
        ,"repostOfId":"6aa868a7d5f0ce06898b8350","repostOf":{"id":"6aa868a7d5f0ce06898b8350","type":"POST","createdAt":"2026-12-08T09:00:00.000Z","author":{"id":"\(viewerId)","username":"republieur"},"copiesEphemeralSource":true,"media":[{"id":"6aa868a7d5f0ce06898b8360","fileName":"copie-plage.jpg","mimeType":"image/jpeg","fileUrl":"https://cdn.meeshy.test/copie-plage.jpg","order":0}]}
        """)
        XCTAssertNil(copy.storyEffects)
        XCTAssertEqual(outer.repost?.copiesEphemeralSource, true)
        for reader in [viewerId, authorId] {
            XCTAssertNil(PublicationKernelKeep.resolve(for: copy, mayLeave: true, viewerId: reader))
            XCTAssertNil(PublicationKernelKeep.resolve(for: outer, mayLeave: true, viewerId: reader))
        }
    }

    /// Une source repartagée d'une autre, ou retirée : l'auteur de l'œuvre est
    /// inconnu, et une scène ne sort pas.
    func test_resolve_sceneWhoseWorkAuthorIsUnknown_offersNothing() {
        var chained = post(media: [("plage.jpg", "image/jpeg")], authorId: viewerId)
        chained.storyEffects = boundedScene()
        chained.repost = RepostContent(id: "r1", author: "relais", authorId: viewerId, authorUsername: "relais", content: "",
                                       type: "POST", storyEffects: boundedScene(), media: chained.media,
                                       originalRepostOfId: "6aa868a7d5f0ce06898b8398")
        XCTAssertNil(PublicationKernelKeep.resolve(for: chained, mayLeave: true, viewerId: viewerId))

        var orphan = post(media: [("plage.jpg", "image/jpeg")], authorId: viewerId)
        orphan.isRepostSourceUnavailable = true
        XCTAssertNil(PublicationKernelKeep.resolve(for: orphan, mayLeave: true, viewerId: viewerId),
                     "une source retirée ne prouve pas que la copie est simple")
    }

    /// L'ABSENCE de scène ne prouve rien quand ce client n'a pas su la lire :
    /// un post composé par un client plus récent reste celui de son auteur.
    func test_resolve_someoneElsesPost_whoseSceneThisClientCannotRead_offersNothing() throws {
        let api: APIPost = JSONStub.decode("""
        {"id":"6aa868a7d5f0ce06898b8301","type":"POST","content":"","createdAt":"2026-12-08T10:00:00.000Z",
         "author":{"id":"\(authorId)","username":"auteur"},
         "storyEffects":{"background":42},
         "media":[{"id":"6aa868a7d5f0ce06898b8310","fileName":"plage.jpg","mimeType":"image/jpeg","fileUrl":"https://cdn.meeshy.test/plage.jpg","order":0}]}
        """)
        let unreadable = api.toFeedPost(preferredLanguages: [])
        XCTAssertNil(unreadable.storyEffects)
        XCTAssertNil(PublicationKernelKeep.resolve(for: unreadable, mayLeave: true, viewerId: viewerId))
        XCTAssertNotNil(PublicationKernelKeep.resolve(for: unreadable, mayLeave: true, viewerId: authorId))
    }

    func test_resolve_singleMediaPost_keepsWithoutAsking() throws {
        let keep = try XCTUnwrap(PublicationKernelKeep.resolve(for: post(media: [("plage.jpg", "image/jpeg")]), mayLeave: true, viewerId: viewerId))
        XCTAssertFalse(keep.asksFirst)
        XCTAssertEqual(keep.whole.count, 1)
        XCTAssertEqual(keep.shown?.fileName, "plage.jpg")
    }

    func test_resolve_closedGate_orNoMedia_offersNothing() {
        XCTAssertNil(PublicationKernelKeep.resolve(for: threeMediaPost, mayLeave: false, viewerId: viewerId))
        XCTAssertNil(PublicationKernelKeep.resolve(for: post(media: []), mayLeave: true, viewerId: viewerId))
    }

    func test_choiceLabels_sayHowManyAndWhichOne() throws {
        let keep = try XCTUnwrap(PublicationKernelKeep.resolve(for: threeMediaPost, mayLeave: true, viewerId: viewerId,
                                                               shownMediaId: "6aa868a7d5f0ce06898b8311"))
        XCTAssertTrue(KernelKeepCopy.wholePublication(count: keep.whole.count).contains("3"))
        let shown = KernelKeepCopy.shownMedia(position: try XCTUnwrap(keep.shownPosition), of: keep.whole.count)
        XCTAssertTrue(shown.contains("2") && shown.contains("3"), shown)
    }

    // MARK: - La galerie plein écran d'une publication

    /// Deux photos, une scène qui ne les couvre pas toutes (ici un ancien
    /// format sans canvas) : la galerie retombe sur des pages de MÉDIAS bruts.
    /// Elles suivent la règle de la publication — la scène d'un autre n'offre
    /// « Ajouter au Kernel » sur aucune page.
    func test_postGallery_someoneElsesSceneRenderedAsMediaPages_offersNoKernelEntry() throws {
        var composed = post(media: [("plage.jpg", "image/jpeg"), ("dune.jpg", "image/jpeg")])
        var legacy = StoryEffects()
        legacy.mediaObjects = [StoryMediaObject(postMediaId: "6aa868a7d5f0ce06898b8310", mediaType: "image", aspectRatio: 1)]
        composed.storyEffects = legacy
        let lot = PostGalleryLot.compose(post: composed, comments: [], preferredLanguages: [])
        XCTAssertEqual(lot.attachments.count, 2, "des pages de médias bruts, pas des scènes")
        let page = try XCTUnwrap(lot.attachments.first)
        let request = MediaSaveRequest(kind: .image, origin: .transmitted, remoteURLString: page.fileUrl, attachmentId: page.id)

        let forViewer = lot.kernelWithheld(in: composed, viewerId: viewerId)
        XCTAssertEqual(forViewer, Set(lot.attachments.map(\.id)))
        XCTAssertFalse(KernelKeepMenuEntry.offers(request: request, attachment: page, withheld: forViewer,
                                                  isRegistered: true, kernelAvailable: true))

        let forAuthor = lot.kernelWithheld(in: composed, viewerId: authorId)
        XCTAssertTrue(forAuthor.isEmpty)
        XCTAssertTrue(KernelKeepMenuEntry.offers(request: request, attachment: page, withheld: forAuthor,
                                                 isRegistered: true, kernelAvailable: true))
    }

    func test_postGallery_plainPublicationOfSomeoneElse_withholdsNothing() {
        let plain = post(media: [("plage.jpg", "image/jpeg"), ("dune.jpg", "image/jpeg")])
        let lot = PostGalleryLot.compose(post: plain, comments: [], preferredLanguages: [])
        XCTAssertTrue(lot.kernelWithheld(in: plain, viewerId: viewerId).isEmpty, "même règle qu'« Enregistrer »")
    }

    // MARK: - Le geste du « ⋯ »

    func test_postAction_multiMedia_asksFirst_andResolvesNothingYet() throws {
        let resolver = FilesByURLResolver()
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: resolver, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        let action = try XCTUnwrap(PostSaveAction.keepInKernelAction(for: threeMediaPost, coordinator: coordinator,
                                                                     shownMediaId: "6aa868a7d5f0ce06898b8312", viewerId: viewerId,
                                                                     isRegistered: true, kernelAvailable: true))
        action()
        XCTAssertEqual(coordinator.pendingKernelChoice?.whole.count, 3)
        XCTAssertTrue(resolver.requests.isEmpty, "rien n'est lu avant la réponse")
        XCTAssertNil(coordinator.kernelBatch)
    }

    func test_postAction_hostDoesNotKnowTheShownMedia_keepsTheWholePublicationWithoutAsking() async throws {
        let resolver = FilesByURLResolver()
        resolver.files = [
            "https://cdn.meeshy.test/plage.jpg": try file([0xFF, 0xD8, 0xFF, 0x01], "jpg"),
            "https://cdn.meeshy.test/vague.mp4": try file([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6D, 0x70, 0x34, 0x32], "mp4"),
            "https://cdn.meeshy.test/dune.jpg": try file([0xFF, 0xD8, 0xFF, 0x02], "jpg"),
        ]
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: resolver, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        let action = try XCTUnwrap(PostSaveAction.keepInKernelAction(for: threeMediaPost, coordinator: coordinator, viewerId: viewerId,
                                                                     isRegistered: true, kernelAvailable: true))
        action()
        XCTAssertNil(coordinator.pendingKernelChoice)
        let prepared = await batch(of: coordinator)
        XCTAssertEqual(prepared?.items.map(\.name), ["plage.jpg", "vague.mp4", "dune.jpg"])
    }

    /// #22801 — la page montrée au TOUCHER, pas celle du rendu du menu.
    func test_postAction_afterASwipe_offersTheMediaShownAtTheTap() throws {
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: FilesByURLResolver(), keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        let action = try XCTUnwrap(PostSaveAction.keepInKernelAction(for: threeMediaPost, coordinator: coordinator,
                                                                     shownMediaId: "6aa868a7d5f0ce06898b8310", viewerId: viewerId,
                                                                     isRegistered: true, kernelAvailable: true))
        coordinator.noteShownMedia("6aa868a7d5f0ce06898b8312", in: threeMediaPost.id)
        action()
        XCTAssertEqual(coordinator.pendingKernelChoice?.shownPosition, 3)
        XCTAssertEqual(coordinator.pendingKernelChoice?.shown?.fileName, "dune.jpg")
    }

    /// Une page notée pour un AUTRE réel du lecteur ne désigne rien ici.
    func test_postAction_pageNotedForAnotherPost_keepsTheStartingMedia() throws {
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: FilesByURLResolver(), keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        coordinator.noteShownMedia("6aa868a7d5f0ce06898b8312", in: "un-autre-reel")
        let action = try XCTUnwrap(PostSaveAction.keepInKernelAction(for: threeMediaPost, coordinator: coordinator,
                                                                     shownMediaId: "6aa868a7d5f0ce06898b8311", viewerId: viewerId,
                                                                     isRegistered: true, kernelAvailable: true))
        action()
        XCTAssertEqual(coordinator.pendingKernelChoice?.shownPosition, 2)
    }

    func test_postAction_someoneElsesScene_offersNoEntry() {
        var scened = threeMediaPost
        scened.storyEffects = boundedScene()
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: FilesByURLResolver(), keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        XCTAssertNil(PostSaveAction.keepInKernelAction(for: scened, coordinator: coordinator, viewerId: viewerId,
                                                       isRegistered: true, kernelAvailable: true))
    }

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

    /// Le critère du lot : garder une publication entière, puis un seul de ses
    /// médias — les deux arrivent à la feuille.
    func test_keepWholePublication_thenOneMedia_bothReachTheSheet() async throws {
        let resolver = FilesByURLResolver()
        resolver.files = [
            "https://cdn.meeshy.test/plage.jpg": try file([0xFF, 0xD8, 0xFF, 0x01], "jpg"),
            "https://cdn.meeshy.test/vague.mp4": try file([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6D, 0x70, 0x34, 0x32], "mp4"),
            "https://cdn.meeshy.test/dune.jpg": try file([0xFF, 0xD8, 0xFF, 0x02], "jpg"),
        ]
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: resolver, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        let keep = try XCTUnwrap(PublicationKernelKeep.resolve(for: threeMediaPost, mayLeave: true, viewerId: viewerId,
                                                               shownMediaId: "6aa868a7d5f0ce06898b8311"))

        await coordinator.keepInKernel(choice: .whole, of: keep)
        let whole = try XCTUnwrap(coordinator.kernelBatch)
        XCTAssertEqual(whole.items.map(\.name), ["plage.jpg", "vague.mp4", "dune.jpg"])
        XCTAssertEqual(whole.items.map(\.category), [.image, .video, .image], "les médias se rangent par type")
        XCTAssertEqual(Set(whole.items.compactMap(\.source)), ["publication"])

        coordinator.kernelBatch = nil
        await coordinator.keepInKernel(choice: .shown, of: keep)
        let one = try XCTUnwrap(coordinator.kernelBatch)
        XCTAssertEqual(one.items.map(\.name), ["vague.mp4"])
    }

    /// Un seul média de trop pour le Kernel : rien n'est préparé, et c'est dit.
    func test_keepWholePublication_oneMediaUnreachable_saysTheFailure_andPreparesNothing() async throws {
        let resolver = FilesByURLResolver()
        resolver.files = ["https://cdn.meeshy.test/plage.jpg": try file([0xFF, 0xD8, 0xFF], "jpg")]
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: resolver, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        let keep = try XCTUnwrap(PublicationKernelKeep.resolve(for: threeMediaPost, mayLeave: true, viewerId: viewerId))
        await coordinator.keepInKernel(choice: .whole, of: keep)
        XCTAssertNil(coordinator.kernelBatch)
        guard case .failed = coordinator.lastOutcome else { return XCTFail("l'échec se dit, il n'est jamais avalé") }
    }

    func test_keepInKernel_sealedGate_preparesNothing() async throws {
        let resolver = FilesByURLResolver()
        let coordinator = MediaSaveCoordinator(exitGate: .sealed, resolver: resolver, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        let keep = try XCTUnwrap(PublicationKernelKeep.resolve(for: threeMediaPost, mayLeave: true, viewerId: viewerId))
        await coordinator.keepInKernel(choice: .whole, of: keep)
        XCTAssertNil(coordinator.kernelBatch)
        XCTAssertTrue(resolver.requests.isEmpty)
    }

    // MARK: - La story

    func test_story_keepsItsMedia_notItsText() {
        let media = [FeedMedia(id: "m1", type: .image, url: "https://cdn.meeshy.test/s1.jpg", thumbnailColor: "000000"),
                     FeedMedia(id: "m2", type: .video, url: nil, thumbnailColor: "000000")]
        let requests = StoryKernelKeep.requests(for: story(media: media), in: group(of: authorId), viewerId: authorId)
        XCTAssertEqual(requests.map(\.remoteURLString), ["https://cdn.meeshy.test/s1.jpg"])
        XCTAssertEqual(requests.first?.kind, .image)
        XCTAssertTrue(StoryKernelKeep.requests(for: story(media: []), in: group(of: authorId), viewerId: authorId).isEmpty)
    }

    /// Une story est une scène : celle d'un autre ne livre jamais ses fichiers
    /// bruts (recadrés, coupés), et aucune permission de sortie n'est servie.
    /// La propriété se lit sur le GROUPE qui porte la story et le compte qui
    /// regarde — l'en-tête ne fait que les transmettre.
    func test_story_ofSomeoneElse_orWithoutAViewer_offersNothing() {
        let media = [FeedMedia(id: "m1", type: .image, url: "https://cdn.meeshy.test/s1.jpg", thumbnailColor: "000000")]
        XCTAssertTrue(StoryKernelKeep.requests(for: story(media: media), in: group(of: authorId), viewerId: viewerId).isEmpty)
        XCTAssertTrue(StoryKernelKeep.requests(for: story(media: media), in: group(of: authorId), viewerId: nil).isEmpty)
        XCTAssertTrue(StoryKernelKeep.requests(for: story(media: media), in: nil, viewerId: authorId).isEmpty)
    }

    /// Une story que je repartage se range dans MON groupe mais montre les
    /// médias de la SOURCE : elle ne livre rien à mon Kernel.
    func test_story_repostedIntoMyOwnGroup_offersNothing() {
        let media = [FeedMedia(id: "m1", type: .image, url: "https://cdn.meeshy.test/source.jpg", thumbnailColor: "000000")]
        let reposted = story(media: media, repostOfId: "6aa868a7d5f0ce06898b8399")
        XCTAssertTrue(StoryKernelKeep.requests(for: reposted, in: group(of: viewerId, [reposted]), viewerId: viewerId).isEmpty)
    }

    /// La copie détachée d'une story d'un autre se range dans MON groupe, sans
    /// `repostOfId` : seul le marqueur de copie la dit étrangère.
    func test_story_detachedCopyInMyOwnGroup_offersNothing() {
        let media = [FeedMedia(id: "m1", type: .image, url: "https://cdn.meeshy.test/copie.jpg", thumbnailColor: "000000")]
        var copy = story(media: media)
        copy.copiesEphemeralSource = true
        XCTAssertNil(copy.repostOfId)
        XCTAssertTrue(StoryKernelKeep.requests(for: copy, in: group(of: viewerId, [copy]), viewerId: viewerId).isEmpty)
    }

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

    func test_storyKeep_bringsItsMediaToTheSheet_asAPublication() async throws {
        let resolver = FilesByURLResolver()
        resolver.files = ["https://cdn.meeshy.test/s1.jpg": try file([0xFF, 0xD8, 0xFF], "jpg")]
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: resolver, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        let media = [FeedMedia(id: "m1", type: .image, url: "https://cdn.meeshy.test/s1.jpg", thumbnailColor: "000000")]
        await coordinator.keepInKernel(StoryKernelKeep.requests(for: story(media: media), in: group(of: authorId), viewerId: authorId),
                                       source: .publication)
        let prepared = await batch(of: coordinator)
        let incoming = try XCTUnwrap(prepared?.items.first)
        XCTAssertEqual(incoming.category, .image)
        XCTAssertEqual(incoming.source, "publication")
    }

    // MARK: - Câblage : l'hôte rend l'action, rien n'est inerte

    func test_saveFlowHost_asksWhatToKeep_andPresentsTheBatchSheet() throws {
        let host = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/MediaSaveFlowHost.swift"))
        XCTAssertTrue(host.contains("pendingKernelChoice"))
        XCTAssertTrue(host.contains("KernelKeepSheet(batch:"))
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
