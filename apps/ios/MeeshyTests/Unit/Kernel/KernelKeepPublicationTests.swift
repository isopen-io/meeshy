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

    private func post(media: [(name: String, mime: String)], type: String = "POST") -> FeedPost {
        let items = media.enumerated().map { index, item in
            #"{"id":"6aa868a7d5f0ce06898b83\#(String(format: "%02d", 10 + index))","fileName":"\#(item.name)","mimeType":"\#(item.mime)","fileUrl":"https://cdn.meeshy.test/\#(item.name)","order":\#(index)}"#
        }.joined(separator: ",")
        let api: APIPost = JSONStub.decode("""
        {"id":"6aa868a7d5f0ce06898b8301","type":"\(type)","content":"Trois souvenirs","createdAt":"2026-12-08T10:00:00.000Z",
         "author":{"id":"68f33afa8ae497b2054c84d7","username":"auteur"},
         "media":[\(items)]}
        """)
        return api.toFeedPost(preferredLanguages: [])
    }

    private var threeMediaPost: FeedPost {
        post(media: [("plage.jpg", "image/jpeg"), ("vague.mp4", "video/mp4"), ("dune.jpg", "image/jpeg")])
    }

    private func story(media: [FeedMedia]) -> StoryItem {
        StoryItem(id: "s1", content: "Coucher", media: media, storyEffects: nil, createdAt: Date(), expiresAt: nil, isViewed: false)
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

    // MARK: - Le geste du « ⋯ »

    func test_postAction_multiMedia_asksFirst_andResolvesNothingYet() throws {
        let resolver = FilesByURLResolver()
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: resolver)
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
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: resolver)
        let action = try XCTUnwrap(PostSaveAction.keepInKernelAction(for: threeMediaPost, coordinator: coordinator, viewerId: viewerId,
                                                                     isRegistered: true, kernelAvailable: true))
        action()
        XCTAssertNil(coordinator.pendingKernelChoice)
        let prepared = await batch(of: coordinator)
        XCTAssertEqual(prepared?.items.map(\.name), ["plage.jpg", "vague.mp4", "dune.jpg"])
    }

    func test_postAction_someoneElsesScene_offersNoEntry() {
        var scened = threeMediaPost
        scened.storyEffects = boundedScene()
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: FilesByURLResolver())
        XCTAssertNil(PostSaveAction.keepInKernelAction(for: scened, coordinator: coordinator, viewerId: viewerId,
                                                       isRegistered: true, kernelAvailable: true))
    }

    /// Un double toucher ne prépare qu'un lot : le second geste, pendant la
    /// préparation ou feuille ouverte, ne relit rien et ne remplace rien.
    func test_keepInKernel_secondTapWhilePreparing_readsNothingMore() async throws {
        let resolver = SlowFilesResolver()
        resolver.files = ["https://cdn.meeshy.test/plage.jpg": try file([0xFF, 0xD8, 0xFF], "jpg")]
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: resolver)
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

    /// Un lot ne tient jamais plus en mémoire que ce qu'un seul média pourrait.
    func test_keepInKernel_batchOverTheBudget_saysSo_andPreparesNothing() async throws {
        let resolver = FilesByURLResolver()
        resolver.files = [
            "https://cdn.meeshy.test/plage.jpg": try file([0xFF, 0xD8, 0xFF, 0x01], "jpg"),
            "https://cdn.meeshy.test/dune.jpg": try file([0xFF, 0xD8, 0xFF, 0x02], "jpg"),
        ]
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: resolver)
        coordinator.kernelBatchBudget = 6
        let requests = ["plage.jpg", "dune.jpg"].map { (name: String) in
            PostSaveMedia(kind: .image, url: "https://cdn.meeshy.test/" + name, fileName: name).request
        }
        await coordinator.keepInKernel(requests, source: .publication)
        XCTAssertNil(coordinator.kernelBatch)
        XCTAssertEqual(coordinator.lastOutcome, .failed(KernelKeepCopy.batchTooLarge))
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
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: resolver)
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
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: resolver)
        let keep = try XCTUnwrap(PublicationKernelKeep.resolve(for: threeMediaPost, mayLeave: true, viewerId: viewerId))
        await coordinator.keepInKernel(choice: .whole, of: keep)
        XCTAssertNil(coordinator.kernelBatch)
        guard case .failed = coordinator.lastOutcome else { return XCTFail("l'échec se dit, il n'est jamais avalé") }
    }

    func test_keepInKernel_sealedGate_preparesNothing() async throws {
        let resolver = FilesByURLResolver()
        let coordinator = MediaSaveCoordinator(exitGate: .sealed, resolver: resolver)
        let keep = try XCTUnwrap(PublicationKernelKeep.resolve(for: threeMediaPost, mayLeave: true, viewerId: viewerId))
        await coordinator.keepInKernel(choice: .whole, of: keep)
        XCTAssertNil(coordinator.kernelBatch)
        XCTAssertTrue(resolver.requests.isEmpty)
    }

    // MARK: - La story

    func test_story_keepsItsMedia_notItsText() {
        let media = [FeedMedia(id: "m1", type: .image, url: "https://cdn.meeshy.test/s1.jpg", thumbnailColor: "000000"),
                     FeedMedia(id: "m2", type: .video, url: nil, thumbnailColor: "000000")]
        let requests = StoryKernelKeep.requests(for: story(media: media), authorUsername: "auteur", isOwnStory: true)
        XCTAssertEqual(requests.map(\.remoteURLString), ["https://cdn.meeshy.test/s1.jpg"])
        XCTAssertEqual(requests.first?.kind, .image)
        XCTAssertTrue(StoryKernelKeep.requests(for: story(media: []), authorUsername: nil, isOwnStory: true).isEmpty)
    }

    /// Une story est une scène : celle d'un autre ne livre jamais ses fichiers
    /// bruts (recadrés, coupés), et aucune permission de sortie n'est servie.
    func test_story_ofSomeoneElse_offersNothing() {
        let media = [FeedMedia(id: "m1", type: .image, url: "https://cdn.meeshy.test/s1.jpg", thumbnailColor: "000000")]
        XCTAssertTrue(StoryKernelKeep.requests(for: story(media: media), authorUsername: "auteur", isOwnStory: false).isEmpty)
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
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: resolver)
        let media = [FeedMedia(id: "m1", type: .image, url: "https://cdn.meeshy.test/s1.jpg", thumbnailColor: "000000")]
        await coordinator.keepInKernel(StoryKernelKeep.requests(for: story(media: media), authorUsername: "auteur", isOwnStory: true), source: .publication)
        let prepared = await batch(of: coordinator)
        let incoming = try XCTUnwrap(prepared?.items.first)
        XCTAssertEqual(incoming.category, .image)
        XCTAssertEqual(incoming.source, "publication")
    }

    // MARK: - Câblage : l'hôte rend l'action, rien n'est inerte

    func test_storyHeader_wiresTheKeepEntry_andTheSheetsHostTheFlow() throws {
        let header = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Stories/Views/StoryViewerView+Header.swift"))
        XCTAssertTrue(header.contains("case .keepInKernel:"))
        let sheets = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Stories/Views/StoryViewerSheets.swift"))
        XCTAssertTrue(sheets.contains(".mediaSaveFlow(kernelKeep)"))
    }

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
